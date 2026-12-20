import { optional, publish } from './files';
import type { Settings } from './settings';

type Mapping = Record<string, unknown>;
type Policy = {
  sleep: { enabled: boolean; timeout: string };
  defaultPlugins: string[];
  'status-reporting'?: Mapping;
};

function mapping(value: unknown): value is Mapping {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function merge(base: Mapping, patch: Mapping): Mapping {
  const result: Mapping = Object.assign(Object.create(null), base);
  for (const [key, value] of Object.entries(patch)) {
    const before = base[key];
    result[key] = mapping(before) && mapping(value) ? merge(before, value) : value;
  }
  return result;
}

function seconds(value: unknown) {
  if (typeof value !== 'string') throw new Error('Invalid timeout');
  const match = /^([1-9]\d*)([smh])$/.exec(value);
  if (!match) throw new Error('Invalid timeout');
  const n = Number(match[1]) * (match[2] === 'h' ? 3600 : match[2] === 'm' ? 60 : 1);
  if (!Number.isSafeInteger(n)) throw new Error('Invalid timeout');
  return n;
}

function readPolicy(file: string): Mapping {
  const data = optional(file);
  if (data === undefined) return {};
  const p = Bun.YAML.parse(data);
  if (!mapping(p) || Object.keys(p).some(k => !['sleep', 'defaultPlugins', 'status-reporting'].includes(k))) {
    throw new Error('Invalid controller mapping');
  }
  if ('sleep' in p) {
    if (!mapping(p.sleep) || Object.keys(p.sleep).some(k => !['enabled', 'timeout'].includes(k))) throw new Error('Invalid sleep');
    if ('enabled' in p.sleep && typeof p.sleep.enabled !== 'boolean') throw new Error('Invalid enabled');
    if ('timeout' in p.sleep) seconds(p.sleep.timeout);
  }
  if ('defaultPlugins' in p && (!Array.isArray(p.defaultPlugins) ||
    p.defaultPlugins.some(item => typeof item !== 'string' || !item.trim()))) throw new Error('Invalid defaultPlugins');
  if ('status-reporting' in p && !mapping(p['status-reporting'])) throw new Error('Invalid status-reporting');
  return p;
}

function patch(file: string) {
  const data = optional(file) ?? '[]';
  if (!Array.isArray(Bun.YAML.parse(data))) throw new Error('Expected Cordis patch list');
  return data;
}

export function resolvePolicy({ path }: Settings, uid: string) {
  const dir = path('config/controller');
  const global = readPolicy(`${dir}/global.config.yml`);
  const scoped = readPolicy(`${dir}/${uid}.config.yml`);
  const defaults = { sleep: { enabled: true, timeout: '5m' }, defaultPlugins: [] };
  const policy = merge(merge(defaults, global), scoped) as Policy;
  return {
    permanent: !policy.sleep.enabled,
    introduce: mapping(scoped.sleep) && scoped.sleep.enabled === false,
    timeout: seconds(policy.sleep.timeout),
    config: JSON.stringify(policy, null, 2),
    global: patch(`${dir}/global.cordis.yml`),
    user: patch(`${dir}/${uid}.cordis.yml`),
  };
}

export type Snapshot = ReturnType<typeof resolvePolicy>;

export function publishPolicy({ path }: Settings, uid: string, data: Snapshot) {
  const dir = path(`runtime/${uid}/inputs`);
  publish(`${dir}/config.yml`, data.config);
  publish(`${dir}/global.cordis.yml`, data.global);
  publish(`${dir}/user.cordis.yml`, data.user);
}
