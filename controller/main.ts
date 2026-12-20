import { watch } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import {
  claimIdle, composeContainer, connect, createNetwork, disconnect, imageId, inspect, kindLabel, managedContainers,
  kill, managedNetworks, projectLabel, remove, removeNetwork, start, stop, userLabel, watchWorkspaceHealth,
} from './docker.ts';
import { activeAllowlist, allowlist, configDir, parseIds, publishRoutes, writeIfChanged } from './config.ts';
import { createWorkspace, seed, workspaceImage } from './workspace.ts';
import { createTrace } from '../trace.mjs';

const trace = createTrace('controller');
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
const readyWaiters = new Map<ServerResponse, string>();
const steadyPollMs = 3000;

function finishWaiter(res: ServerResponse, status: number): void {
  if (readyWaiters.delete(res)) res.writeHead(status).end();
}

function labels(uid: string, kind: string): Record<string, string> {
  return { [projectLabel]: projectName, [userLabel]: uid, [kindLabel]: kind };
}

async function reconcile(checkIdle: boolean): Promise<void> {
  const reconcileStartedAt = performance.now();
  trace('reconcile.start');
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
    trace('container.inspect', { uid, phase: 'reconcile', state: State.Status, health: State.Health?.Status });
    if (State.Status !== 'running' || State.Health?.Status !== 'healthy') continue;
    trace('container.healthy', { uid });
    if (checkIdle && !wakeRequests.has(uid)) {
      const activity = await claimIdle(id).catch(() => 'probe-failed');
      if (activity === 'idle') {
        readyIds.delete(uid);
        await stop(id).catch(err => console.error(`Could not stop idle workspace ${uid}:`, err));
        continue;
      }
    }
    ready.set(uid, `${projectName}-dsh-${uid}`);
    wakeRequests.delete(uid);
  }
  await publishRoutes(ids, ready);
  trace('routes.published', { allowedUsers: ids.length, readyUsers: ready.size });
  readyIds = new Set(ready.keys());
  for (const [res, uid] of readyWaiters) {
    if (!desired.has(uid)) finishWaiter(res, 404);
    else if (readyIds.has(uid)) finishWaiter(res, 204);
  }
  await writeIfChanged(activeAllowlist, ids.length ? `${ids.join('\n')}\n` : '');
  await writeFile(readyFile, '');
  trace('readiness.published', { readyUsers: readyIds.size });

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
      trace('workspace.wake.start', { uid });
      const name = `${projectName}-dsh-${uid}`;
      let id = workspaces.get(uid);
      if (id) {
        const current = await inspect(id);
        if (current.Image !== await imageId(workspaceImage)) {
          trace('container.recreate.image_changed', { uid });
          console.log(`Recreating workspace ${uid} for updated workspace image`);
          await remove(id, true);
          workspaces.delete(uid);
          id = undefined;
        }
      }
      if (!id) {
        trace('workspace.seed.request', { uid });
        await seed(uid, hostUsers, labels(uid, 'seed'));
        trace('workspace.seed.complete', { uid });
      }
      const network = userNetworks.get(uid) ?? await createNetwork(name, labels(uid, 'network'));
      if (!attached.has(network.Id)) await connect(network, router.Id);
      if (!id) {
        trace('container.create.request', { uid });
        ({ Id: id } = await createWorkspace(name, uid, network, labels(uid, 'workspace'), hostUsers, hostConfig, host));
        trace('container.create.complete', { uid });
      }
      const { State } = await inspect(id);
      trace('container.inspect', { uid, phase: 'wake', state: State.Status });
      if (State.Status === 'created' || State.Status === 'exited') {
        trace('container.start.request', { uid, state: State.Status });
        await start(id);
        trace('container.start.complete', { uid });
        console.log(`Started workspace ${uid}`);
      }
    } catch (err) {
      trace('workspace.wake.error', { uid, errorCode: (err as NodeJS.ErrnoException)?.code });
      console.error(`Workspace ${uid}:`, err);
    }
  }
  trace('reconcile.end', { durationMs: Math.round(performance.now() - reconcileStartedAt) });
}

let shuttingDown = false;
let running: Promise<void> | undefined;
let pending = false;
let idlePending = false;
let debounce: ReturnType<typeof setTimeout> | undefined;

function schedule(checkIdle = false): void {
  if (shuttingDown) return;
  pending = true;
  idlePending ||= checkIdle;
  if (running) return;
  running = (async () => {
    while (pending && !shuttingDown) {
      pending = false;
      const checkIdle = idlePending;
      idlePending = false;
      try {
        await reconcile(checkIdle);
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
const poll = setInterval(() => schedule(true), steadyPollMs);
const healthEvents = new AbortController();
void watchWorkspaceHealth(projectName, () => {
  trace('container.health_changed');
  schedule();
}, healthEvents.signal);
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
      trace('wake.accepted', { uid });
      schedule();
    }
    if (readyIds.has(uid)) return res.writeHead(204).end();
    if (req.method === 'POST') return res.writeHead(202).end();
    if (res.destroyed) return;
    readyWaiters.set(res, uid);
    const timer = setTimeout(() => finishWaiter(res, 202), 20_000);
    res.once('close', () => {
      clearTimeout(timer);
      readyWaiters.delete(res);
    });
  } catch {
    res.writeHead(503).end();
  }
});
wakeServer.listen(socketPath);
schedule(true);

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  healthEvents.abort();
  for (const res of readyWaiters.keys()) finishWaiter(res, 503);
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
        const { State } = await inspect(item.Id);
        if (State.Status === 'running') await kill(item.Id);
      }));
    for (const result of results) {
      if (result.status === 'rejected') console.error('Could not kill workspace:', result.reason);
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
