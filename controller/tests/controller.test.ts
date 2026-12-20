import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Controller } from '../src/controller';
import { settings } from '../src/settings';
import { readKey, verifyToken } from '../../shared/token';
import { engine } from './engine';

let root: string;
let docker: ReturnType<typeof engine>;
let l2: ReturnType<typeof Bun.serve>;
let controller: Controller;
let now: number;
let ready: boolean;
let routed: boolean;
const path = (name: string) => join(root, name);
const put = (name: string, data: unknown) => writeFileSync(path(name), typeof data === 'string' ? data : JSON.stringify(data));
const read = (name: string) => Bun.YAML.parse(readFileSync(path(name), 'utf8')) as any;
const policy = 'config/controller/A.config.yml';
const input = 'runtime/A/inputs/config.yml';
const presence = 'runtime/A/reports/presence.json';
const sleep = 'runtime/A/inputs/sleep.json';
const wake = 'state/A/wake.json';
const routes = () => read('routes/workspaces.yml').http.routers;
const direct = () => Object.values(routes()).some((r: any) => r.rule === 'Header(`X-Forwarded-Email`, `A`)');

function create(registry = true, env = {}) {
  return new Controller(settings({
    PROJECT_NAME: 'test', DSH_PUBLIC_URL: 'https://dsh.example', DOCKER_SOCKET: docker.socket,
    REGISTRY_PATH: registry ? path('config/allowed_ids') : undefined, L2_URL: l2.url.origin, ...env,
  }, root));
}

function request(url = '/_cloud-dsh/wake', uid = 'A', headers: Record<string, string> = {}) {
  return controller.handle(new Request('http://controller' + url, { headers: { 'X-Forwarded-Email': uid, ...headers } }));
}

function report(fields = {}) {
  put(presence, { generation: 'one', timestamp: now, clients: 0, blockers: [], nextExecutionAt: null, ...fields });
}

async function tick(seconds = 0) {
  now += seconds;
  await controller.reconcile(now);
}

async function open() {
  request();
  await tick();
  await tick();
  expect(request().status).toBe(204);
}

beforeEach(() => {
  now = 1800000000;
  ready = routed = true;
  root = mkdtempSync(join(tmpdir(), 'ctl-'));
  for (const name of ['config/controller', 'users', 'runtime', 'routes', 'state']) mkdirSync(path(name), { recursive: true });
  put('config/allowed_ids', 'A\nB\n');
  docker = engine(root);
  l2 = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
    const uid = req.headers.get('X-Forwarded-Email');
    const pathname = new URL(req.url).pathname;
    const match = Object.values(routes()).some((r: any) => r.rule.includes('`, `' + uid + '`)') &&
      (!r.rule.includes('Path(') || r.rule.includes('`' + pathname + '`')));
    const ok = match && ready && (pathname === '/_cloud-dsh/status' || routed);
    return new Response(null, { status: ok ? 200 : 503 });
  } });
  controller = create();
});

afterEach(() => {
  docker.stop();
  l2.stop(true);
  rmSync(root, { recursive: true, force: true });
});

test('cold navigation and reconnect coalesce; require both launcher and L2 readiness', async () => {
  expect(request('/healthz', '').status).toBe(200);
  expect(request('/', '../A').status).toBe(403);
  expect(request('/', 'C').status).toBe(403);
  expect(request('/asset.js', 'B').status).toBe(503);
  expect(request('/', 'A', { accept: 'text/html' }).headers.get('content-type')).toContain('text/html');
  expect(request('/socket', 'A', { upgrade: 'websocket' }).status).toBe(503);
  ready = false;
  await Promise.all([tick(), tick()]);
  expect(docker.starts).toBe(1);
  expect(direct()).toBe(false);
  ready = true;
  routed = false;
  await tick();
  expect(direct()).toBe(true);
  expect(request().status).toBe(503);
  routed = true;
  await tick();
  expect(request().status).toBe(204);
  ready = false;
  await tick();
  expect(direct()).toBe(false);
  expect(docker.starts).toBe(1);
  expect(docker.created).toHaveLength(1);
  expect(docker.created[0].Env).toEqual(['DSH_PUBLIC_URL=https://dsh.example']);
});

test('only scoped permanent introduces a home; atomic overrides, invalid policy and image replacement', async () => {
  put('config/controller/global.config.yml', 'sleep: {enabled: false}\ndefaultPlugins: [starter]\nstatus-reporting: {a: 1, b: 2}');
  put(policy, 'status-reporting: {a: 3}');
  await tick();
  expect(docker.starts).toBe(0);
  put(policy, 'sleep: {enabled: false}\nstatus-reporting: {a: 3}\ndefaultPlugins: []');
  put('config/controller/A.cordis.yml', '- id: test');
  await tick();
  expect(read(input)).toMatchObject({ 'status-reporting': { a: 3, b: 2 }, defaultPlugins: [] });
  expect(read('runtime/A/inputs/user.cordis.yml')).toEqual([{ id: 'test' }]);
  expect(readdirSync(path('users/A/dsh-config'))).toEqual([]);
  expect(docker.created[0].HostConfig.Mounts).toEqual([
    ...['workspace', 'dsh-config', 'cache'].map((dir, i) => expect.objectContaining({
      Source: `/host/users/A/${dir}`, Target: ['/home/node', '/dsh-home', '/core-cache'][i],
    })),
    expect.objectContaining({ Source: '/host/runtime/A/inputs', Target: '/etc/cloud-dsh', ReadOnly: true }),
    expect.objectContaining({ Source: '/host/runtime/A/reports', Target: '/run/cloud-dsh', ReadOnly: false }),
  ]);
  put('users/A/dsh-config/user', 'preserved');
  put(policy, 'sleep: {enabled: nope}');
  docker.image = 'new';
  await tick();
  expect(read(input).defaultPlugins).toEqual([]);
  expect(docker.starts).toBe(1);
  docker.exit();
  await tick();
  expect(docker.created).toHaveLength(2);
  expect(read('users/A/dsh-config/user')).toBe('preserved');
  rmSync(path(policy));
  await tick();
  expect(read(input).defaultPlugins).toEqual(['starter']);
  expect(existsSync(path('users/B'))).toBe(false);
});

test('blockers, stale or unsafe presence and conflicting generation never commit sleep', async () => {
  put(policy, 'sleep: {timeout: 5s}');
  await open();
  for (const fields of [{ clients: 1 }, { blockers: ['terminal'] }, { timestamp: now - 16 }, { nextExecutionAt: 'unknown' }]) {
    report(); await tick();
    now += 5; report(fields); await tick();
    expect(existsSync(path(sleep))).toBe(false);
  }
  rmSync(path(presence));
  symlinkSync(path('config/allowed_ids'), path(presence));
  await tick(5);
  rmSync(path(presence));
  report(); await tick(); await tick(5);
  expect(read(sleep)).toMatchObject({ generation: 'one', phase: 'request', expiresAt: now + 10 });
  expect(direct()).toBe(false);
  put('runtime/A/reports/sleep-ack.json', { ...read(sleep), accepted: true, generation: 'old', nextExecutionAt: null });
  await tick();
  expect(read(sleep).phase).toBe('request');
  request('/ws', 'A', { upgrade: 'websocket' });
  await tick();
  expect(existsSync(path(sleep))).toBe(false);
});

test('no commit on negative ack, expired ack, new blockers, or newly imminent execution', async () => {
  put(policy, 'sleep: {timeout: 5s}');
  await open();
  for (const reason of ['rejected', 'expired', 'busy', 'imminent']) {
    report(); await tick(); await tick(5);
    const claim = read(sleep);
    put('runtime/A/reports/sleep-ack.json', {
      ...claim, accepted: reason !== 'rejected', nextExecutionAt: reason === 'imminent' ? now + 30 : null,
    });
    if (reason === 'busy') report({ blockers: ['job'] });
    await tick(reason === 'expired' ? 10 : 0);
    expect(existsSync(path(sleep))).toBe(false);
    expect(docker.running()).toBe(true);
  }
});

test('post-commit reconnect waits for exit then starts compatible container once', async () => {
  put(policy, 'sleep: {timeout: 5s}');
  await open();
  report(); await tick(); await tick(5);
  put('runtime/A/reports/sleep-ack.json', { ...read(sleep), accepted: true, nextExecutionAt: null });
  await tick();
  expect(request('/ws', 'A', { upgrade: 'websocket' }).status).toBe(503);
  await tick();
  expect(request().status).toBe(503);
  expect(docker.starts).toBe(1);
  docker.exit();
  await tick();
  expect(docker.created).toHaveLength(1);
  expect(docker.starts).toBe(2);
  expect(request().status).toBe(204);
});

test('a startup report before launcher readiness does not consume a persisted wake', async () => {
  mkdirSync(path('state/A'));
  put(wake, { nextExecutionAt: now + 30 });
  ready = false;
  await tick();
  expect(docker.starts).toBe(1);
  report({ blockers: ['startup'] });
  await tick();
  expect(read(wake).nextExecutionAt).toBe(now + 30);
  ready = true;
  report();
  await tick();
  expect(existsSync(path(wake))).toBe(false);
});

test('invalid policy without a previous snapshot blocks start until repaired', async () => {
  put(policy, 'sleep: {timeout: soon}');
  request(); await tick();
  expect(docker.starts).toBe(0);
  put(policy, 'sleep: {timeout: 20s}');
  await tick();
  expect(docker.starts).toBe(1);
});

test('no controller configuration directory required for defaults or revocation', async () => {
  rmSync(path('config/controller'), { recursive: true });
  await open();
  expect(read(input)).toEqual({ sleep: { enabled: true, timeout: '5m' }, defaultPlugins: [] });
  put('config/allowed_ids', 'B');
  docker.routerDown = true;
  await tick();
  expect(docker.running()).toBe(false);
  expect(direct()).toBe(false);
});

test('optional proxy receives a network alias; workspace receives only its own token', async () => {
  const key = path('workspace.key');
  controller = create(true, { LLM_PROXY_SERVICE: 'llm-proxy', KEY_PATH: key });
  await open();
  const { Env, HostConfig } = docker.created[0];
  expect(docker.aliases).toEqual(['llm-proxy']);
  expect(Env).toContain('CLOUD_DSH_LLM_URL=http://llm-proxy:8080');
  const token = Env.find((s: string) => s.startsWith('CLOUD_DSH_LLM_TOKEN=')).split('=')[1];
  expect(verifyToken(readKey(key), token)).toBe('A');
  expect(JSON.stringify(HostConfig.Mounts)).not.toContain('workspace.key');
});

test('final ack persists deadline before commit, overdue restart and cancellation', async () => {
  put(policy, 'sleep: {timeout: 5s}');
  await open();
  report(); await tick(); await tick(5);
  const due = now + 60;
  put('runtime/A/reports/sleep-ack.json', { ...read(sleep), accepted: true, nextExecutionAt: due });
  await tick();
  expect(read(sleep).phase).toBe('commit');
  expect(read(wake).nextExecutionAt).toBe(due);
  expect(direct()).toBe(false);
  docker.exit();
  await tick(29);
  expect(controller.nextDelay(now * 1000)).toBe(1000);
  expect(docker.starts).toBe(1);
  controller = create();
  await tick(2);
  expect(docker.starts).toBe(2);
  report({ generation: 'two', nextExecutionAt: due }); await tick(); await tick(5);
  expect(existsSync(path(sleep))).toBe(false);
  report({ generation: 'two' }); await tick();
  expect(existsSync(path(wake))).toBe(false);
});

test('bad registry withdraws routes without deletion; valid revocation beats pending and permanent wakes', async () => {
  put(policy, 'sleep: {enabled: false}');
  await open();
  report({ nextExecutionAt: now + 60 }); await tick();
  expect(existsSync(path(wake))).toBe(true);
  put('config/allowed_ids', '../bad'); await tick();
  expect(direct()).toBe(false);
  expect(docker.running()).toBe(true);
  expect(request().status).toBe(503);
  put('config/allowed_ids', ''); await tick();
  expect(request().status).toBe(403);
  expect(docker.running()).toBe(false);
  expect(docker.networks).toHaveLength(0);
  expect(existsSync(path(wake))).toBe(false);
  expect(existsSync(path('users/A/workspace'))).toBe(true);
  controller = create(false);
  await open();
});
