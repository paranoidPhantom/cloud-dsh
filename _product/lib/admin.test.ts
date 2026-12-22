import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GET, POST } from '../app/api/route';
import { authorize, snapshot, update } from './admin';

let dir: string;
const origin = 'https://dsh.example.test';
const headers = new Headers({ 'X-Verified-ID': 'Alice', origin, 'content-type': 'application/json' });
const session = () => authorize(headers);
const file = (name: string) => join(dir, name);
const write = (name: string, data: unknown) => writeFileSync(file(name), typeof data === 'string' ? data : JSON.stringify(data));
const read = (name: string) => readFileSync(file(name), 'utf8');
const globalFile = 'llm-proxy/global.config.yml';
const old = { CONFIG_DIR: process.env.CONFIG_DIR, ADMIN_ORIGIN: process.env.ADMIN_ORIGIN, IDENTITY_HEADER: process.env.IDENTITY_HEADER };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'admin-test-'));
  Object.assign(process.env, { CONFIG_DIR: dir, ADMIN_ORIGIN: origin, IDENTITY_HEADER: 'X-Verified-ID' });
  mkdirSync(file('controller'));
  mkdirSync(file('llm-proxy'));
  write('allowed_ids', '\nAlice\r\n456\r\n');
  write(globalFile, {
    upstreams: { gateway: { baseURL: 'https://example.test/v1', headers: { Authorization: 'Bearer private-value' } } },
    vproviders: { standard: { enabled: true, displayName: 'Standard', models: [] } },
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const [key, value] of Object.entries(old)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

test('the verified first UID is checked on every request; bad registries and cross-origin writes fail closed', async () => {
  const request = (id: string) => new Request(`${origin}/admin/api/`, { headers: { 'X-Verified-ID': id } });
  expect(GET(request('Alice')).status).toBe(200);
  expect(GET(request('alice')).status).toBe(403);
  expect(GET(request('456')).status).toBe(403);
  const post = new Request(`${origin}/admin/api/`, { method: 'POST', headers, body: '{}' });
  post.headers.set('origin', 'https://other.test');
  expect((await POST(post)).status).toBe(403);
  write('allowed_ids', '456\nAlice\n');
  expect(GET(request('Alice')).status).toBe(403);
  for (const invalid of ['', 'Alice\nglobal', 'Alice\n../bad']) {
    write('allowed_ids', invalid);
    expect(GET(request('Alice')).status).toBe(503);
  }
  rmSync(file('allowed_ids'));
  expect(GET(request('Alice')).status).toBe(503);
});

test('admission preserves order and case, rejects stale changes and never removes the admin', () => {
  const { version } = snapshot(session());
  expect(() => update(session(), { action: 'revoke', uid: 'Alice', version })).toThrow('administrator');
  expect(() => update(session(), { action: 'admit', uid: '../bad', version })).toThrow('Invalid');
  update(session(), { action: 'admit', uid: 'alice', version });
  expect(read('allowed_ids')).toBe('Alice\n456\nalice\n');
  expect(() => update(session(), { action: 'revoke', uid: '456', version })).toThrow('changed');
  update(session(), { action: 'revoke', uid: '456', version: snapshot(session()).version });
  expect(read('allowed_ids')).toBe('Alice\nalice\n');
});

test('sleep inherits defaults and preserves unrelated settings; access only publishes enabled overrides', () => {
  const path = 'controller/456.config.yml';
  write('controller/global.config.yml', 'sleep: { timeout: 30s }');
  write(path, 'defaultPlugins: [hello]\nstatus-reporting: { plan: Pro }');
  const data = snapshot(session(), '456');
  expect(data.sleep?.defaults.timeout).toBe('30s');
  const sleep = { action: 'sleep', uid: '456', version: data.sleep!.version };
  expect(() => update(session(), { ...sleep, sleep: { timeout: '0s' } })).toThrow('Invalid');
  update(session(), { ...sleep, sleep: { enabled: false } });
  expect(Bun.YAML.parse(read(path))).toEqual({ defaultPlugins: ['hello'], 'status-reporting': { plan: 'Pro' }, sleep: { enabled: false } });
  expect(() => update(session(), { ...sleep, sleep: {} })).toThrow('changed');
  const access = { action: 'access', uid: '456', version: data.access!.version };
  expect(() => update(session(), { ...access, access: { unknown: true } })).toThrow('Unknown');
  update(session(), { ...access, access: { standard: false } });
  expect(Bun.YAML.parse(read('llm-proxy/456.config.yml'))).toEqual({ vproviders: { standard: { enabled: false } } });
  const remove = { action: 'provider', version: data.catalog!.version, id: 'standard', value: null };
  expect(() => update(session(), remove)).toThrow('override');
  update(session(), { ...access, version: snapshot(session(), '456').access!.version, access: {} });
  update(session(), remove);
  expect(snapshot(session()).catalog!.providers).toHaveLength(0);
});

test('catalog never returns literal headers, rejects literal edits and protects model routes', () => {
  const data = snapshot(session());
  expect(JSON.stringify(data)).not.toContain('private-value');
  const edit = { action: 'upstream', id: 'gateway', version: data.catalog!.version };
  const baseURL = 'https://example.test/v1';
  expect(() => update(session(), { ...edit, value: { baseURL, headers: { Key: 'secret' } } })).toThrow('Invalid');
  expect(() => update(session(), { ...edit, value: { baseURL: 'http://example.test' } })).toThrow('HTTPS');
  const value = { baseURL, headers: { Authorization: 'Bearer ${TOKEN}', User: '{uid}' } };
  update(session(), { ...edit, value });
  const model = { action: 'model', provider: 'standard', id: 'fast', version: snapshot(session()).catalog!.version };
  update(session(), { ...model, value: { id: 'fast', name: 'Fast', route: { upstream: 'gateway', model: 'example/fast' } } });
  const version = snapshot(session()).catalog!.version;
  expect(() => update(session(), { ...edit, version, value: null })).toThrow('models');
  expect(read(globalFile)).toContain('Bearer ${TOKEN}');
  expect(snapshot(session()).catalog!.providers[0].models[0].name).toBe('Fast');
});

test('usage is read-only, omits bodies and expires buckets independently of error retention', () => {
  const path = 'llm-proxy/Alice.usage.yml';
  const counts = { requests: 1, missingUsage: 0, input: 100, output: 10, cacheRead: 50, cacheWrite: 0, reasoning: 3 };
  const vproviders = { standard: { fast: counts } };
  const error = { timestamp: 101, model: 'fast', vprovider: 'standard', body: 'sensitive', status: 429 };
  write(path, { daily: { start: 100, vproviders }, allTime: { vproviders }, errors: [error, { ...error, timestamp: 90 }] });
  const before = read(path);
  const result = snapshot(session(), 'Alice', 86500).usage!;
  expect(result.periods.find(p => p.period === 'daily')!.rows).toEqual([]);
  expect(result.periods.find(p => p.period === 'allTime')!.rows[0]).toMatchObject(counts);
  expect(result.errors).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain('sensitive');
  expect(read(path)).toBe(before);
});
