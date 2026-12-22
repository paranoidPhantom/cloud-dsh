import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, chownSync, lstatSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { catalog, command, controller, editableUpstream, model, overrides, uid, usage } from './schema';

export class AdminError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function read(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw new AdminError('Expected a regular configuration file.', 503);
  return readFileSync(path, 'utf8');
}

function decode<T>(raw: string | null, schema: z.ZodType<T>, fallback: unknown): T {
  try {
    return schema.parse(raw === null ? fallback : parse(raw, { maxAliasCount: 0, logLevel: 'error' }));
  } catch {
    throw new AdminError('Invalid configuration. Repair the file before editing.', 422);
  }
}

function revision(...files: (string | null)[]) {
  return createHash('sha256').update(JSON.stringify(files)).digest('hex');
}

function checkVersion(actual: string, expected: string) {
  if (actual !== expected) throw new AdminError('Configuration changed. Refresh before saving.', 409);
}

// One synchronous read/check/rename per edit in the single admin process.
function publish(path: string, previous: string | null, value: string) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const original = lstatSync(path, { throwIfNoEntry: false });
    writeFileSync(temporary, value, { flag: 'wx', mode: 0o600 });
    // The auth proxy may read allowed_ids under a different OS account.
    if (original) {
      chownSync(temporary, original.uid, original.gid);
      chmodSync(temporary, original.mode & 0o777);
    }
    checkVersion(revision(read(path)), revision(previous));
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function authorize(headers: Pick<Headers, 'get'>, write = false) {
  if (write && (!process.env.ADMIN_ORIGIN || headers.get('origin') !== process.env.ADMIN_ORIGIN)) {
    throw new AdminError('Invalid request origin.', 403);
  }
  return requireAdministrator(headers.get(process.env.IDENTITY_HEADER || 'X-Forwarded-Email'));
}

export function requireAdministrator(verifiedUid: string | null) {
  const dir = process.env.CONFIG_DIR;
  if (!dir) throw new AdminError('Missing CONFIG_DIR.', 503);
  const registry = join(dir, 'allowed_ids');
  const raw = read(registry);
  const users = [...new Set(raw?.split(/\r?\n/).filter(line => line.trim()))];
  if (!raw || !users.length || users.some(id => !uid.safeParse(id).success)) {
    throw new AdminError('Admission registry unavailable or invalid.', 503);
  }
  if (verifiedUid !== users[0]) {
    throw new AdminError('Administrator access required.', 403);
  }
  return { dir, users, registry, raw };
}

type Session = ReturnType<typeof authorize>;

function policy<T>(dir: string, service: string, id: string, schema: z.ZodType<T>, fallback: unknown = {}) {
  const path = join(dir, service, `${id}.config.yml`);
  const raw = read(path);
  return { path, raw, data: decode(raw, schema, fallback) };
}

function globalCatalog(dir: string) {
  return policy(dir, 'llm-proxy', 'global', catalog, { upstreams: {}, vproviders: {} });
}

function publicCatalog(file: ReturnType<typeof globalCatalog>) {
  return {
    version: revision(file.raw),
    upstreams: Object.entries(file.data.upstreams).map(([id, value]) => ({
      id, baseURL: value.baseURL, headers: editableUpstream.safeParse(value).success ? value.headers ?? {} : null,
    })),
    providers: Object.entries(file.data.vproviders).map(([id, value]) => ({
      id, displayName: value.displayName, enabled: value.enabled,
      models: value.models.map(entry => model.strip().parse(entry)),
    })),
  };
}

function workspace(dir: string, id: string) {
  const defaults = policy(dir, 'controller', 'global', controller);
  const file = policy(dir, 'controller', id, controller);
  return { file, defaults, version: revision(defaults.raw, file.raw) };
}

function usageFor(dir: string, id: string, now: number) {
  const data = decode(read(join(dir, 'llm-proxy', `${id}.usage.yml`)), usage, {});
  const lifetimes = { hourly: 3600, daily: 86400, weekly: 604800, monthly: 2592000, allTime: Infinity };
  const periods = (Object.keys(lifetimes) as (keyof typeof lifetimes)[]).map(period => {
    const bucket = data[period];
    const expires = period === 'allTime' ? null : (bucket?.start ?? 0) + lifetimes[period];
    const active = bucket && (expires === null || now < expires);
    const rows = active ? Object.entries(bucket.vproviders).flatMap(([provider, models]) =>
      Object.entries(models).map(([alias, counts]) => ({ provider, alias, ...counts }))) : [];
    return { period, expires: active ? expires : null, rows };
  });
  return { periods, errors: data.errors.filter(e => e.timestamp >= now - 86400).reverse() };
}

function available<T>(load: () => T): T | null {
  try { return load(); } catch { return null; }
}

export function snapshot(session: Session, id = session.users[0], now = Math.floor(Date.now() / 1000)) {
  const { dir, users } = session;
  if (!users.includes(id)) throw new AdminError('User not admitted.', 404);
  const global = available(() => globalCatalog(dir));
  return {
    users, id, version: revision(session.raw),
    catalog: global && publicCatalog(global),
    sleep: available(() => {
      const { file, defaults, version } = workspace(dir, id);
      return { version, defaults: { enabled: true, timeout: '5m', ...defaults.data.sleep }, value: file.data.sleep ?? {} };
    }),
    access: global && available(() => {
      const file = policy(dir, 'llm-proxy', id, overrides);
      const values = Object.entries(file.data.vproviders ?? {});
      if (values.some(([key]) => !Object.hasOwn(global.data.vproviders, key))) return null;
      return { version: revision(global.raw, file.raw), value: Object.fromEntries(values.map(([key, v]) => [key, v.enabled])) };
    }),
    usage: available(() => usageFor(dir, id, now)),
  };
}
export type Snapshot = ReturnType<typeof snapshot>;

function checkReferences(dir: string, provider: string) {
  for (const name of readdirSync(join(dir, 'llm-proxy'))) {
    if (!name.endsWith('.config.yml')) continue;
    const id = name.slice(0, -'.config.yml'.length);
    if (!uid.safeParse(id).success) continue;
    const scoped = policy(dir, 'llm-proxy', id, overrides);
    if (Object.hasOwn(scoped.data.vproviders ?? {}, provider)) {
      throw new AdminError(`Remove the access override for ${id} first.`);
    }
  }
}

export function update(session: Session, body: unknown) {
  const result = command.safeParse(body);
  if (!result.success) {
    const field = result.error.issues[0].path.join('.') || 'request';
    throw new AdminError(`Invalid ${field}. Check the format and required fields.`);
  }
  const cmd = result.data;
  const { dir, users } = session;
  if ('uid' in cmd) {
    if (cmd.action === 'admit' || cmd.action === 'revoke') {
      checkVersion(revision(session.raw), cmd.version);
      if (cmd.uid === users[0]) throw new AdminError('The administrator cannot be removed.');
      const admit = cmd.action === 'admit';
      if (users.includes(cmd.uid) === admit) throw new AdminError(admit ? 'Already admitted.' : 'Not admitted.');
      const next = admit ? [...users, cmd.uid] : users.filter(id => id !== cmd.uid);
      return publish(session.registry, session.raw, next.join('\n') + '\n');
    }
    if (!users.includes(cmd.uid)) throw new AdminError('User not admitted.', 404);
    if (cmd.action === 'sleep') {
      const { file, version } = workspace(dir, cmd.uid);
      checkVersion(version, cmd.version);
      if (Object.keys(cmd.sleep).length) file.data.sleep = cmd.sleep;
      else delete file.data.sleep;
      return publish(file.path, file.raw, stringify(file.data));
    }
  }
  const global = globalCatalog(dir);
  const { upstreams, vproviders } = global.data;
  if (cmd.action === 'access') {
    const file = policy(dir, 'llm-proxy', cmd.uid, overrides);
    checkVersion(revision(global.raw, file.raw), cmd.version);
    const entries = Object.entries(cmd.access).map(([id, enabled]) => {
      if (!Object.hasOwn(vproviders, id)) throw new AdminError('Unknown provider.');
      return [id, { enabled }];
    });
    return publish(file.path, file.raw, stringify({ vproviders: Object.fromEntries(entries) }));
  }
  checkVersion(revision(global.raw), cmd.version);
  switch (cmd.action) {
    case 'upstream': {
      if (cmd.value) {
        if (new URL(cmd.value.baseURL).protocol !== 'https:') throw new AdminError('Use an HTTPS upstream URL.');
        upstreams[cmd.id] = cmd.value;
      } else {
        if (Object.values(vproviders).some(p => p.models.some(m => m.route.upstream === cmd.id))) {
          throw new AdminError('Move or remove models routed to this upstream first.');
        }
        delete upstreams[cmd.id];
      }
      break;
    }
    case 'provider': {
      if (cmd.value) {
        const models = Object.hasOwn(vproviders, cmd.id) ? vproviders[cmd.id].models : [];
        vproviders[cmd.id] = { ...cmd.value, models };
      } else {
        if (vproviders[cmd.id]?.models?.length) throw new AdminError('Remove the provider’s models first.');
        checkReferences(dir, cmd.id);
        delete vproviders[cmd.id];
      }
      break;
    }
    case 'model': {
      if (!Object.hasOwn(vproviders, cmd.provider)) throw new AdminError('Unknown provider.');
      const models = vproviders[cmd.provider].models;
      const index = models.findIndex(m => m.id === cmd.id);
      if (!cmd.value) {
        if (index < 0) throw new AdminError('Unknown model.');
        models.splice(index, 1);
      } else {
        if (cmd.value.id !== cmd.id || !Object.hasOwn(upstreams, cmd.value.route.upstream)) throw new AdminError('Invalid model route or alias.');
        if (index < 0) models.push(cmd.value);
        else models[index] = { ...models[index], contextWindow: undefined, maxTokens: undefined, ...cmd.value };
      }
      break;
    }
  }
  return publish(global.path, global.raw, stringify(catalog.parse(global.data)));
}
