import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { isUid, readRegistry } from '../../shared/identity';
import { Docker, type Inventory } from './docker';
import { prepare } from './files';
import { publishPolicy, resolvePolicy, type Snapshot } from './policy';
import { Presence } from './presence';
import { Routes } from './routes';
import type { Settings } from './settings';

function response(status: number, html?: string) {
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  if (html) headers.set('Content-Type', 'text/html; charset=utf-8');
  if (status === 503) headers.set('Retry-After', '1');
  return new Response(html, { status, headers });
}

export class Controller {
  readonly docker: Docker;
  private routes: Routes;
  private snapshots = new Map<string, Snapshot>();
  private presence = new Map<string, Presence>();
  private wakes = new Set<string>();
  private active?: Promise<void>;
  private retry = false;
  readonly running = new Set<string>();

  constructor(private config: Settings, private changed = () => {}) {
    this.docker = new Docker(config);
    this.routes = new Routes(config);
    this.routes.publish();
  }

  handle(req: Request) {
    const path = new URL(req.url).pathname;
    if (path === '/healthz') return response(200);
    const uid = req.headers.get(this.config.header);
    if (!isUid(uid)) return response(403);
    const registry = readRegistry(this.config.registry);
    if (registry === null) return response(503);
    if (registry && !registry.has(uid)) return response(403);
    if (req.method !== 'GET' || path === '/_cloud-dsh/status' || path === '/_cloud-dsh/route-ready') return response(503);
    const ws = req.headers.get('upgrade')?.toLowerCase() === 'websocket';
    const poll = path === '/_cloud-dsh/wake';
    const navigation = req.headers.get('sec-fetch-mode') === 'navigate' || req.headers.get('accept')?.includes('text/html');
    if (!poll && !ws && !navigation) return response(503);
    const presence = this.presence.get(uid);
    presence?.cancel();
    if (poll && this.routes.ready.has(uid) && !presence?.committed) return response(204);
    this.wakes.add(uid);
    this.changed();
    if (ws || poll) return response(503);
    return response(200, readFileSync(this.config.template, 'utf8'));
  }

  // Serialize inventory snapshots; process independent workspaces concurrently.
  reconcile(now?: number): Promise<void> {
    if (this.active) {
      this.retry = true;
      return this.active;
    }
    this.active = (async () => {
      do {
        this.retry = false;
        await this.pass(now);
      } while (this.retry);
    })().finally(() => { this.active = undefined; });
    return this.active;
  }

  private policy(uid: string) {
    try {
      this.snapshots.set(uid, resolvePolicy(this.config, uid));
    } catch {
      console.error(`Invalid controller policy for ${uid}`);
    }
    return this.snapshots.get(uid);
  }

  private async pass(now?: number) {
    const { path, registry } = this.config;
    const allowed = readRegistry(registry);
    this.routes.restrict(allowed);
    if (allowed === null) {
      for (const state of this.presence.values()) state.cancel();
      return;
    }
    const inventory = await this.docker.inventory();
    const homes = new Set(readdirSync(path('users'), { withFileTypes: true })
      .filter(entry => entry.isDirectory() && isUid(entry.name)).map(entry => entry.name));
    const uids = new Set([...homes, ...this.wakes, ...inventory.containers.keys(), ...inventory.networks.keys(),
      ...this.presence.keys(), ...readdirSync(path('state')).filter(isUid)]);
    let files: string[] = [];
    try {
      files = readdirSync(path('config/controller'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('Cannot list controller policies');
    }
    for (const file of files) {
      const uid = file.slice(0, -'.config.yml'.length);
      if (file.endsWith('.config.yml') && isUid(uid)) uids.add(uid);
    }
    const clock = () => now ?? Math.floor(Date.now() / 1000);
    const candidates = new Map<string, Snapshot>();
    this.running.clear();
    await Promise.all([...uids].map(async uid => {
      try {
        if (allowed && !allowed.has(uid)) {
          this.wakes.delete(uid);
          this.snapshots.delete(uid);
          this.presence.delete(uid);
          rmSync(path(`state/${uid}/wake.json`), { force: true });
          rmSync(path(`runtime/${uid}/inputs/sleep.json`), { force: true });
          await this.docker.revoke(inventory, uid);
          return;
        }
        const policy = this.policy(uid);
        if (policy && await this.workspace(inventory, uid, policy, homes.has(uid), clock())) {
          candidates.set(uid, policy);
          this.routes.candidate(uid, this.docker.name(uid));
          return;
        }
      } catch (error) {
        console.error(`Workspace ${uid}:`, error);
      }
      this.routes.clear(uid);
    }));
    this.routes.publish();
    await Promise.all([...candidates].map(async ([uid, policy]) => {
      const ready = await this.routes.probe(uid, 'status');
      const state = this.presence.get(uid)!;
      try {
        state.observe(clock(), policy.timeout, ready && !this.wakes.has(uid) && !policy.permanent);
        if (ready && !state.pending && !state.committed) {
          this.routes.direct.add(uid);
          return;
        }
      } catch (error) {
        console.error(`Presence ${uid}:`, error);
      }
      this.routes.direct.delete(uid);
      this.routes.ready.delete(uid);
    }));
    this.routes.publish();
    await Promise.all([...this.routes.direct].map(async uid => {
      if (await this.routes.probe(uid, 'route-ready')) {
        this.routes.ready.add(uid);
        this.wakes.delete(uid);
      } else {
        this.routes.ready.delete(uid);
      }
    }));
  }

  private async workspace(inventory: Inventory, uid: string, policy: Snapshot, home: boolean, now: number) {
    let state = this.presence.get(uid);
    if (!state) {
      state = new Presence(this.config, uid);
      this.presence.set(uid, state);
    }
    const item = inventory.containers.get(uid);
    const current = item ? await this.docker.inspect(item.Id) : undefined;
    const running = current?.State.Status === 'running';
    if (!running) {
      state.stopped();
      if (!this.wakes.has(uid) && !policy.introduce && !(policy.permanent && home) && !state.due(now)) return false;
      if (current && !['created', 'exited'].includes(current.State.Status)) return false;
    }
    prepare(this.config, uid);
    publishPolicy(this.config, uid, policy);
    if (!running) {
      for (const file of ['presence.json', 'sleep-ack.json']) {
        rmSync(this.config.path(`runtime/${uid}/reports/${file}`), { force: true });
      }
      await this.docker.start(inventory, uid, current);
    } else {
      const network = inventory.networks.get(uid);
      if (!network) throw new Error('Missing workspace network');
      await this.docker.connect(inventory, network);
    }
    this.running.add(uid);
    return true;
  }

  nextDelay(now: number) {
    let ms = this.wakes.size ? 1000 : 10000;
    for (const [uid, state] of this.presence) {
      if (state.pending) ms = Math.min(ms, 1000);
      if (state.next !== null && !this.running.has(uid)) {
        const delay = (state.next - 30) * 1000 - now;
        // A slow inventory or L2 probe can span the deadline.
        ms = Math.min(ms, delay > 0 ? delay : 1000);
      }
    }
    return ms;
  }
}
