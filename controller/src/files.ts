import {
  chownSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync,
  readSync, renameSync, writeFileSync,
} from 'node:fs';
import type { Settings } from './settings';

export function optional(path: string) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

// Only used inside controller-owned directories. L2 ignores the temporary extension.
export function publish(path: string, content: string) {
  if (optional(path) === content) return;
  writeFileSync(`${path}.tmp`, content);
  renameSync(`${path}.tmp`, path);
}

// Reports come from arbitrary workspace code. Never follow links, block on pipes,
// or read unbounded data into the controller.
export function report(path: string) {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 65536) return;
    const buffer = Buffer.alloc(stat.size);
    if (readSync(fd, buffer, 0, buffer.length, 0) !== stat.size) return;
    return JSON.parse(buffer.toString());
  } catch {
    return;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function directory(path: string, writable = false) {
  const created = mkdirSync(path, { recursive: true });
  if (!lstatSync(path).isDirectory()) throw new Error(`Expected directory: ${path}`);
  if (created && writable && process.getuid?.() === 0) chownSync(path, 1000, 1000);
}

export function prepare({ path }: Settings, uid: string) {
  for (const name of ['users', 'runtime', 'state']) directory(path(`${name}/${uid}`));
  for (const name of ['workspace', 'dsh-config', 'cache']) directory(path(`users/${uid}/${name}`), true);
  directory(path(`runtime/${uid}/reports`), true);
  directory(path(`runtime/${uid}/inputs`));
}
