import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { issueToken, loadOrCreateKey, readKey, verifyToken } from './token';

test('only the controller initializes the persistent deployment key', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cloud-dsh-key-'));
  const path = join(dir, 'key');
  try {
    expect(() => readKey(path)).toThrow();
    const key = loadOrCreateKey(path);
    expect(key.length).toBe(32);
    expect(loadOrCreateKey(path)).toEqual(key);
    expect(readKey(path)).toEqual(key);
    writeFileSync(path, 'invalid');
    expect(() => readKey(path)).toThrow();
    expect(() => loadOrCreateKey(path)).toThrow();
    expect(readFileSync(path, 'utf8')).toBe('invalid');
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('only a canonical token for the exact UID and deployment is accepted', () => {
  const key = new Uint8Array(32);
  const token = issueToken(key, 'User_7');
  // Independent Web Crypto fixture for the documented v1 payload and an all-zero test key.
  expect(token).toBe('v1.User_7.xhwsrv0xGAkyvwmvd7WzOIAiiOjAt_ksByRPMaey1SY');
  expect(issueToken(key, 'User_7')).toBe(token);
  expect(verifyToken(key, token)).toBe('User_7');
  expect(verifyToken(new Uint8Array(32).fill(1), token)).toBeNull();
  for (const invalid of ['', token + '=', token + '.extra', token.slice(0, -1), token.replace('v1', 'v2'), token.replace('User', 'user')]) {
    expect(verifyToken(key, invalid)).toBeNull();
  }
  expect(() => issueToken(key, 'global')).toThrow();
});
