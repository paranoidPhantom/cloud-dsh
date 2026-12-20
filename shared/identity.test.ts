import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isUid, readRegistry } from './identity';

test('UIDs are exact, case-sensitive ASCII identifiers', () => {
  for (const value of ['1', 'Global', 'a_b-C', 'x'.repeat(64)]) {
    expect(isUid(value)).toBe(true);
  }
  for (const value of [null, 123, ['123'], '', 'global', '-a', '_a', 'é', 'a.b', '../a', 'a ', 'a\n', 'x'.repeat(65)]) {
    expect(isUid(value)).toBe(false);
  }
});

test('omission, registry failure, and an explicit empty list are distinct', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cloud-dsh-registry-'));
  const path = join(dir, 'allowed_ids');
  try {
    expect(readRegistry()).toBeUndefined();
    expect(readRegistry(path)).toBeNull();
    writeFileSync(path, '');
    expect(readRegistry(path)).toEqual(new Set());
    writeFileSync(path, 'Alice\r\n\r\nalice\r\n123\r\n');
    expect(readRegistry(path)).toEqual(new Set(['Alice', 'alice', '123']));
    writeFileSync(path, '123\nglobal\n');
    expect(readRegistry(path)).toBeNull();
    writeFileSync(path, '123\n');
    expect(readRegistry(path)).toEqual(new Set(['123']));
  } finally {
    rmSync(dir, { recursive: true });
  }
});
