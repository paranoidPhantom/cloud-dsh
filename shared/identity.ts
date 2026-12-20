import { readFileSync } from 'node:fs';

export function isUid(value: unknown): value is string {
  return typeof value === 'string' && value !== 'global' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value);
}

// undefined: intentionally omitted. null: deny access, but do not revoke resources.
export function readRegistry(path?: string): Set<string> | null | undefined {
  if (path === undefined) return undefined;
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  const ids = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!isUid(line)) return null;
    ids.add(line);
  }
  return ids;
}
