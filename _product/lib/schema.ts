import { z } from 'zod';

export const uid = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).refine(id => id !== 'global');
const text = z.string().refine(value => !!value.trim());
const key = text.refine(value => value !== '__proto__');
const providerId = key.refine(id => encodeURIComponent(id) === id && id !== '.' && id !== '..');
const timeout = z.string().regex(/^[1-9]\d*[smh]$/).refine(value => {
  const scale = value.endsWith('h') ? 3600 : value.endsWith('m') ? 60 : 1;
  return Number.isSafeInteger(Number(value.slice(0, -1)) * scale);
});
const sleep = z.strictObject({ enabled: z.boolean().optional(), timeout: timeout.optional() });
export const controller = z.strictObject({
  sleep: sleep.optional(),
  defaultPlugins: z.array(text).optional(),
  'status-reporting': z.record(z.string(), z.unknown()).optional(),
});
export const overrides = z.strictObject({
  vproviders: z.record(providerId, z.strictObject({ enabled: z.boolean().optional() })).optional(),
});

const upstream = z.strictObject({
  baseURL: z.url().refine(value => {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  }),
  headers: z.record(key, text).optional(),
});
export const editableUpstream = upstream.refine(item => {
  const names = new Set<string>();
  for (const [name, value] of Object.entries(item.headers ?? {})) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || names.has(name.toLowerCase())) return false;
    if (!/^(?:Bearer )?(?:\$\{[A-Za-z_][A-Za-z_0-9]*\}|\{uid\})$/.test(value)) return false;
    names.add(name.toLowerCase());
  }
  return true;
});
export const model = z.strictObject({
  id: text, name: text,
  contextWindow: z.int().positive().optional(), maxTokens: z.int().positive().optional(),
  input: z.array(z.enum(['text', 'image'])).optional(), reasoning: z.boolean().optional(),
  route: z.strictObject({ upstream: key, model: text }),
});
const provider = z.strictObject({ displayName: text, enabled: z.boolean() });
export const catalog = z.strictObject({
  upstreams: z.record(key, upstream),
  vproviders: z.record(providerId, provider.extend({ models: z.array(model.loose()) })),
}).refine(data => Object.values(data.vproviders).every(({ models }) =>
  new Set(models.map(m => m.id)).size === models.length &&
  models.every(m => Object.hasOwn(data.upstreams, m.route.upstream))));

const version = z.string();
export const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.enum(['admit', 'revoke']), uid, version }),
  z.strictObject({ action: z.literal('sleep'), uid, version, sleep }),
  z.strictObject({ action: z.literal('access'), uid, version, access: z.record(providerId, z.boolean()) }),
  z.strictObject({ action: z.literal('upstream'), version, id: key, value: editableUpstream.nullable() }),
  z.strictObject({ action: z.literal('provider'), version, id: providerId, value: provider.nullable() }),
  z.strictObject({ action: z.literal('model'), version, provider: providerId, id: text, value: model.nullable() }),
]);
export type Command = z.infer<typeof command>;
export type Model = z.infer<typeof model>;

const count = z.int().nonnegative();
const counters = z.object({
  requests: count, missingUsage: count, input: count, output: count,
  cacheRead: count, cacheWrite: count, reasoning: count,
});
const bucket = z.object({ start: count.optional(), vproviders: z.record(key, z.record(key, counters)) });
export const usage = z.object({
  hourly: bucket.optional(), daily: bucket.optional(), weekly: bucket.optional(),
  monthly: bucket.optional(), allTime: bucket.optional(),
  errors: z.array(z.object({ timestamp: count, vprovider: text, model: text, status: count })).default([]),
});
