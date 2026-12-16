import { watch } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import {
  composeContainer, connect, createNetwork, disconnect, inspect, kindLabel, managedContainers,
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
await rm(readyFile, { force: true });

function labels(uid: string, kind: string): Record<string, string> {
  return { [projectLabel]: projectName, [userLabel]: uid, [kindLabel]: kind };
}

async function reconcile(): Promise<void> {
  // Validate the whole file before making changes, including updates to OAuth's copy.
  const ids = parseIds(await readFile(allowlist, 'utf8'));
  const desired = new Set(ids);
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

  // Only publish routes for users present in this snapshot with healthy workspaces.
  const ready = new Map<string, string>();
  for (const uid of ids) {
    const id = workspaces.get(uid);
    const network = userNetworks.get(uid);
    if (!id || !network || !attached.has(network.Id)) continue;
    const { State } = await inspect(id);
    if (State.Status === 'running' && State.Health?.Status === 'healthy') {
      ready.set(uid, `${projectName}-dsh-${uid}`);
    }
  }
  await publishRoutes(ids, ready);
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
schedule();

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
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
