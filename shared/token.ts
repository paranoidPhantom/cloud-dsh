import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { isUid } from './identity';

export function readKey(path: string): Buffer {
  const key = readFileSync(path);
  if (key.length !== 32) throw new Error('Expected a 32-byte deployment key');
  return key;
}

export function loadOrCreateKey(path: string): Buffer {
  try {
    return readKey(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  // Publish a complete key without replacing one created by a concurrent startup.
  const temporary = `${path}.${randomBytes(16).toString('hex')}`;
  writeFileSync(temporary, randomBytes(32), { flag: 'wx', mode: 0o600 });
  try {
    linkSync(temporary, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  } finally {
    unlinkSync(temporary);
  }
  return readKey(path);
}

export function issueToken(key: Uint8Array, uid: string): string {
  if (!isUid(uid)) throw new Error('Invalid workspace UID');
  if (key.length !== 32) throw new Error('Expected a 32-byte deployment key');
  const signature = createHmac('sha256', key).update(`cloud-dsh:llm:v1:${uid}`).digest('base64url');
  return `v1.${uid}.${signature}`;
}

export function verifyToken(key: Uint8Array, token: string): string | null {
  const match = /^v1\.([A-Za-z0-9_-]{1,64})\.[A-Za-z0-9_-]{43}$/.exec(token);
  if (!match || !isUid(match[1])) return null;
  const expected = issueToken(key, match[1]);
  return timingSafeEqual(Buffer.from(expected), Buffer.from(token)) ? match[1] : null;
}
