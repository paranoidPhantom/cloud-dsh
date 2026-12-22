import { expect, test } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture } from './fixture';

// Opt in only on a disposable Linux runner with the four candidate images loaded.
const mode = process.env.CLOUD_DSH_STACK_TEST;
const origin = 'https://127.0.0.1:9443';
const tls = { rejectUnauthorized: false }; // Traefik's temporary certificate on loopback.

async function until(label: string, check: () => boolean | Promise<boolean>, seconds = 45) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (await check()) return;
    await Bun.sleep(1000);
  }
  throw Error(`Timed out: ${label}`);
}

async function login(uid: string) {
  const cookies = new Map<string, string>();
  const headers = () => ({ cookie: [...cookies.values()].join('; '), origin });
  async function get(path: string) {
    const response = await fetch(origin + path, {
      tls, redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { ...headers(), accept: 'text/html', 'X-Forwarded-Email': '456' },
    });
    for (const field of response.headers.getSetCookie()) {
      const value = field.split(';')[0];
      cookies.set(value.split('=')[0], value);
    }
    return response;
  }
  const start = await get('/oauth2/start?rd=/');
  expect(start.status).toBe(302);
  const auth = new URL(start.headers.get('location')!);
  expect(auth.origin).toBe('http://mock:9000');
  const query = new URLSearchParams({
    state: auth.searchParams.get('state')!, code: `${uid}:${auth.searchParams.get('nonce') ?? ''}`,
  });
  const callback = await get(`/oauth2/callback?${query}`);
  expect(callback.status).toBe(302);
  return { get, headers };
}

async function events(client: Awaited<ReturnType<typeof login>>) {
  const socket = new WebSocket('wss://127.0.0.1:9443/api/remote.mux', { headers: client.headers(), tls });
  const frame = await new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('No DSH event frame')), 15000);
    socket.onopen = () => socket.send(JSON.stringify({ type: 'open', streamId: 'ci', endpoint: '$events', payload: { args: {} } }));
    socket.onmessage = event => { clearTimeout(timer); resolve(JSON.parse(event.data)); };
    socket.onerror = () => { clearTimeout(timer); reject(Error('DSH websocket failed')); };
  });
  expect(frame).toMatchObject({ type: 'item', streamId: 'ci', value: { type: 'ready' } });
  return socket;
}

test.skipIf(!mode)('candidate images: authenticated cold boot, DSH events and revocation', async () => {
  expect(['smoke', 'full']).toContain(mode);
  const full = mode === 'full';
  const cwd = mkdtempSync(join(tmpdir(), 'cloud-dsh-stack-'));
  const project = `ci-${crypto.randomUUID()}`;
  const path = (file: string) => join(cwd, file);
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, COMPOSE_PROJECT_NAME: project,
    COMPOSE_PROFILES: full ? 'llm-proxy' : '', PUBLIC_HOST: '127.0.0.1', IMAGE_TAG: 'candidate',
    TELEGRAM_CLIENT_ID: 'test', TELEGRAM_CLIENT_SECRET: 'fixture', COOKIE_SECRET: '0123456789abcdef0123456789abcdef',
    ACME_EMAIL: 'test@example.test',
  };
  const stack = fixture();
  stack.services.controller.environment.DSH_PUBLIC_URL = origin;
  stack.services.admin.environment.ADMIN_ORIGIN = origin;
  stack.services['auth-proxy'].environment.OAUTH2_PROXY_REDIRECT_URL = `${origin}/oauth2/callback`;
  writeFileSync(path('compose.yml'), JSON.stringify(stack));
  for (const dir of ['auth', 'config/controller', 'config/llm-proxy', 'users', 'runtime', 'state', 'secrets', 'routes']) {
    mkdirSync(path(dir), { recursive: true });
  }
  copyFileSync(join(import.meta.dir, '../auth/sign_in.html'), path('auth/sign_in.html'));
  copyFileSync(join(import.meta.dir, 'mock.ts'), path('mock.ts'));
  function admit(ids: string) {
    writeFileSync(path('config/next'), ids);
    renameSync(path('config/next'), path('config/allowed_ids'));
  }
  admit('123\n456\n');
  if (full) {
    writeFileSync(path('llm-proxy.env'), 'GATEWAY_API_KEY=fixture\n');
    writeFileSync(path('config/llm-proxy/global.config.yml'), JSON.stringify({
      upstreams: { mock: { baseURL: 'http://mock:9000/v1', headers: { Authorization: 'Bearer ${GATEWAY_API_KEY}', 'X-User': '{uid}' } } },
      vproviders: { standard: { enabled: true, displayName: 'Fixture', models: [
        { id: 'fast', name: 'Fast', contextWindow: 32000, maxTokens: 1024, input: ['text'], route: { upstream: 'mock', model: 'mock/fast' } },
      ] } },
    }));
  }
  function docker(...args: string[]) {
    const result = Bun.spawnSync(['docker', ...args], { cwd, env });
    if (result.exitCode !== 0) throw Error(`Docker ${args[0]} failed: ${result.stderr.toString()}`);
    return result.stdout.toString().trim();
  }
  const compose = (...args: string[]) => docker('compose', ...args);
  const managed = (uid: string) => docker('ps', '-aq', '--filter', `label=cloud-dsh.project=${project}`, '--filter', `label=cloud-dsh.user=${uid}`);
  const inspect = (id: string) => JSON.parse(docker('inspect', id))[0];
  try {
    compose('up', '-d', '--wait', '--wait-timeout', '120');
    await until('sign-in', async () => {
      const page = await fetch(origin, { tls, redirect: 'manual' }).catch(() => null);
      return !!page && (await page.text()).includes('Sign in to your workspace');
    });
    expect(managed('123')).toBe('');
    const alice = await login('123');
    await until('admin panel', async () => (await alice.get('/admin/')).status === 200);
    const registry = await (await alice.get('/admin/api/')).json();
    expect(registry.users).toEqual(['123', '456']);
    const saved = await fetch(`${origin}/admin/api/`, {
      method: 'POST', tls, headers: { ...alice.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'admit', uid: '789', version: registry.version }),
    });
    expect(saved.status).toBe(200);
    expect((await (await alice.get('/admin/api/')).json()).users).toEqual(['123', '456', '789']);
    const other = await login('456');
    expect((await other.get('/admin/api/')).status).toBe(403);
    expect(managed('123')).toBe('');
    const pages = await Promise.all([alice.get('/'), alice.get('/')]);
    for (const page of pages) expect(await page.text()).toContain('/_cloud-dsh/wake');
    await until('cold workspace routed', async () => (await alice.get('/_cloud-dsh/wake')).status === 204, 420);
    const id = managed('123');
    expect(id).toMatch(/^[a-f0-9]+$/);
    expect(managed('456')).toBe('');
    expect((await alice.get('/')).headers.getSetCookie().length).toBeGreaterThan(0);
    expect((await alice.get('/')).status).toBe(200);
    const socket = await events(alice);
    await until('bookkeeping client', () => docker('exec', id, 'bun', '-e', `
      const file = Bun.file('/run/cloud-dsh/presence.json');
      if (await file.exists()) console.log(JSON.parse(await file.text()).clients > 0);
    `) === 'true');
    const workspace = inspect(id);
    expect(workspace.Mounts.every((mount: any) => mount.Source.startsWith(path('users/123/')) || mount.Source.startsWith(path('runtime/123/')))).toBe(true);
    expect(workspace.Mounts.find((m: any) => m.Destination === '/etc/cloud-dsh').RW).toBe(false);
    const networks = Object.keys(workspace.NetworkSettings.Networks);
    expect(networks).toHaveLength(1);
    expect(inspect(compose('ps', '-q', 'workspace-router')).NetworkSettings.Networks[networks[0]]).toBeDefined();
    if (full) {
      const bob = await login('456');
      await bob.get('/');
      await until('second UID', async () => (await bob.get('/_cloud-dsh/wake')).status === 204, 420);
      expect(inspect(managed('456')).NetworkSettings.Networks[networks[0]]).toBeUndefined();
      const stream = docker('exec', id, 'bun', '-e', `
        const headers = {authorization: 'Bearer ' + process.env.CLOUD_DSH_LLM_TOKEN, 'content-type': 'application/json'};
        const base = process.env.CLOUD_DSH_LLM_URL;
        const catalog = await (await fetch(base + '/vproviders', {headers})).json();
        if (!catalog.providers.standard || JSON.stringify(catalog).includes('mock/fast')) process.exit(1);
        const response = await fetch(base + '/standard/v1/chat/completions', {
          method: 'POST', headers, body: JSON.stringify({model: 'fast', messages: [], stream: true})
        });
        console.log(await response.text());
      `);
      expect(stream).toContain('[DONE]');
      // Usage snapshots are private to the proxy's OS user, not the CI runner.
      await until('proxy usage', () => compose('exec', '-T', 'llm-proxy', 'bun', '-e', `
        const file = Bun.file('/config/llm-proxy/123.usage.yml');
        if (await file.exists()) console.log(Bun.YAML.parse(await file.text()).allTime.vproviders.standard.fast.input);
      `) === '3');
      admit('123\ninvalid.uid\n');
      await until('invalid registry', async () => (await alice.get('/_cloud-dsh/route-ready')).status !== 200);
      expect(inspect(id).State.Running).toBe(true);
      admit('123\n456\n');
      await until('route recovery', async () => (await alice.get('/_cloud-dsh/route-ready')).status === 200);
    }
    admit('456\n');
    await until('revoked live workspace', () => !managed('123') && socket.readyState === WebSocket.CLOSED);
    expect(existsSync(path('users/123/workspace'))).toBe(true);
    expect((await alice.get('/_cloud-dsh/wake')).status).not.toBe(204);
    admit('');
    await until('networks withdrawn', () => !docker('network', 'ls', '-q', '--filter', `label=cloud-dsh.project=${project}`));
  } finally {
    compose('down', '--volumes');
  }
}, 1_500_000);
