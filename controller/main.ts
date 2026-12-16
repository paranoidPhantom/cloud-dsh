import { watch } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import {
  claimIdle, composeContainer, connect, createNetwork, disconnect, inspect, kindLabel, managedContainers,
  managedNetworks, projectLabel, remove, removeNetwork, start, stop, userLabel,
} from './docker.ts';
import { activeAllowlist, allowlist, configDir, parseIds, publishRoutes, writeIfChanged } from './config.ts';
import { createWorkspace, seed } from './workspace.ts';

const project = process.env.PROJECT_NAME;
const publicHost = process.env.PUBLIC_HOST;
if (!project || !publicHost) throw new Error('PROJECT_NAME and PUBLIC_HOST are required');
const projectName = project;
const host = publicHost;
const readyFile = '/tmp/controller-ready';
const socketPath = '/wake/controller.sock';
await rm(readyFile, { force: true });
await rm(socketPath, { force: true });
let readyIds = new Set<string>();
const wakeRequests = new Set<string>();

function labels(uid: string, kind: string): Record<string, string> {
  return { [projectLabel]: projectName, [userLabel]: uid, [kindLabel]: kind };
}

async function reconcile(): Promise<void> {
  // Validate the whole file before making changes, including updates to OAuth's copy.
  const ids = parseIds(await readFile(allowlist, 'utf8'));
  const desired = new Set(ids);
  for (const uid of wakeRequests) if (!desired.has(uid)) wakeRequests.delete(uid);
  const router = await composeContainer(projectName, 'workspace-router');
  const controller = await composeContainer(projectName, 'workspace-controller');
  const hostUsers = controller.Mounts.find(mount => mount.Destination === '/users')?.Source;
  const hostConfig = controller.Mounts.find(mount => mount.Destination === configDir)?.Source;
  if (!hostUsers || !hostConfig) throw new Error('Controller is missing its users or config bind mount');

  const containers = await managedContainers(projectName);
  const networks = await managedNetworks(projectName);
  const attached = new Set(Object.values(router.NetworkSettings.Networks).map(network => network.NetworkID));
  const workspaces = new Map(containers.filter(item => item.Labels[kindLabel] === 'workspace')
    .map(item => [item.Labels[userLabel], item.Id]));
  const userNetworks = new Map(networks.filter(item => item.Labels[kindLabel] === 'network')
    .map(item => [item.Labels[userLabel], item]));

  // Only publish direct workspace routes for healthy containers in this snapshot.
  const ready = new Map<string, string>();
  for (const uid of ids) {
    const id = workspaces.get(uid);
    const network = userNetworks.get(uid);
    if (!id || !network || !attached.has(network.Id)) continue;
    const { State } = await inspect(id);
    if (State.Status !== 'running' || State.Health?.Status !== 'healthy') continue;
    const activity = wakeRequests.has(uid) ? 'wake-requested' : await claimIdle(id).catch(() => 'probe-failed');
    console.log(`Workspace ${uid} idle check: ${activity}`);
    if (activity === 'idle') {
      readyIds.delete(uid);
      await stop(id).catch(err => console.error(`Could not stop idle workspace ${uid}:`, err));
      continue;
    }
    ready.set(uid, `${projectName}-dsh-${uid}`);
    wakeRequests.delete(uid);
  }
  await publishRoutes(ids, ready);
  readyIds = new Set(ready.keys());
  await writeIfChanged(activeAllowlist, ids.length ? `${ids.join('\n')}\n` : '');
  await writeFile(readyFile, '');

  for (const item of containers) {
    const kind = item.Labels[kindLabel];
    if (kind === 'seed') {
      await remove(item.Id, true); // Left behind by an interrupted controller.
    } else if (kind === 'workspace' && !desired.has(item.Labels[userLabel])) {
      await stop(item.Id);
      await remove(item.Id);
      console.log(`Removed workspace ${item.Labels[userLabel]} (files kept)`);
    }
  }
  for (const [uid, network] of userNetworks) {
    if (desired.has(uid)) continue;
    if (attached.has(network.Id)) await disconnect(network, router.Id);
    await removeNetwork(network);
  }

  for (const uid of ids) {
    if (shuttingDown) break;
    if (!wakeRequests.has(uid)) continue;
    try {
      const name = `${projectName}-dsh-${uid}`;
      let id = workspaces.get(uid);
      if (!id) await seed(uid, hostUsers, labels(uid, 'seed'));
      const network = userNetworks.get(uid) ?? await createNetwork(name, labels(uid, 'network'));
      if (!attached.has(network.Id)) await connect(network, router.Id);
      if (!id) {
        ({ Id: id } = await createWorkspace(name, uid, network, labels(uid, 'workspace'), hostUsers, hostConfig, host));
      }
      const { State } = await inspect(id);
      if (State.Status === 'created' || State.Status === 'exited') {
        await start(id);
        console.log(`Started workspace ${uid}`);
      }
    } catch (err) {
      console.error(`Workspace ${uid}:`, err);
    }
  }
}

let shuttingDown = false;
let running: Promise<void> | undefined;
let pending = false;
let debounce: ReturnType<typeof setTimeout> | undefined;

function schedule(): void {
  if (shuttingDown) return;
  pending = true;
  if (running) return;
  running = (async () => {
    while (pending && !shuttingDown) {
      pending = false;
      try {
        await reconcile();
      } catch (err) {
        console.error('Workspace reconciliation failed:', err);
      }
    }
  })().finally(() => { running = undefined; });
}

function watchAllowlist() {
  try {
    const watcher = watch(configDir, (_event, filename) => {
      if (filename !== null && filename !== 'allowed_ids') return;
      clearTimeout(debounce);
      debounce = setTimeout(schedule, 250);
    });
    watcher.on('error', err => {
      console.error('Allowlist watcher failed; using periodic reconciliation:', err);
      watcher.close();
    });
    return watcher;
  } catch (err) {
    console.error('Allowlist watcher unavailable; using periodic reconciliation:', err);
  }
}

const watcher = watchAllowlist();
const poll = setInterval(schedule, 3000);
const wakeServer = createServer(async (req, res) => {
  const uid = req.url?.slice(1);
  if (!uid || !/^[1-9][0-9]{0,19}$/.test(uid) || (req.method !== 'POST' && req.method !== 'GET')) {
    return res.writeHead(404).end();
  }
  try {
    if (shuttingDown) return res.writeHead(503).end();
    const ids = parseIds(await readFile(allowlist, 'utf8'));
    if (!ids.includes(uid)) return res.writeHead(404).end();
    if (shuttingDown) return res.writeHead(503).end();
    if (req.method === 'POST') {
      wakeRequests.add(uid);
      schedule();
    }
    res.writeHead(readyIds.has(uid) ? 204 : 202).end();
  } catch {
    res.writeHead(503).end();
  }
});
wakeServer.listen(socketPath);
schedule();

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  wakeServer.close();
  watcher?.close();
  clearInterval(poll);
  clearTimeout(debounce);
  await running;
  try {
    await publishRoutes([], new Map());
  } finally {
    const containers = await managedContainers(projectName);
    const results = await Promise.allSettled(containers.filter(item => item.Labels[kindLabel] === 'workspace')
      .map(async item => {
        await stop(item.Id);
        await remove(item.Id);
      }));
    for (const result of results) {
      if (result.status === 'rejected') console.error('Could not stop or remove workspace:', result.reason);
    }
  }
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    shutdown().catch(err => {
      console.error('Workspace shutdown failed:', err);
      process.exitCode = 1;
    });
  });
}
