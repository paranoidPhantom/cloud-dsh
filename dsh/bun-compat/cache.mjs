import { createHash } from 'node:crypto';
import { accessSync, constants, lstatSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const DEFAULT_DSH_HOME = '/dsh-home';
export const PROFILE_NAME = 'web';
export const CACHE_ROOT = '/tmp/dsh-aot-cache';

const COMPAT_DIR = '/usr/local/lib/bun-compat';
const COMPAT_FILES = [
  'aot.mjs',
  'cache.mjs',
  'compile.mjs',
  'entry.mjs',
  'node-pty.mjs',
  'plugin.mjs',
  'probe.mjs',
  'startup.mjs',
  'undici.mjs',
];
const INSTALL_FILES = [
  '/usr/local/lib/bun.patch.yml',
  '/opt/dsh/node_modules/@deepseek-ai/dsh/package.json',
];

export function dshHomePath() {
  const value = process.env.DSH_HOME;
  return value && value.trim() ? value : DEFAULT_DSH_HOME;
}

export function profileDir(dshHome = dshHomePath()) {
  return join(dshHome, 'profiles', PROFILE_NAME);
}

function addFile(hash, path, label = path) {
  hash.update(label);
  hash.update('\0');
  try {
    hash.update(readFileSync(path));
  } catch {
    hash.update('<missing>');
  }
  hash.update('\0');
}

function addStat(hash, path) {
  hash.update(path);
  hash.update('\0');
  try {
    const stats = statSync(path);
    hash.update(`${stats.size}:${stats.mtimeMs}`);
  } catch {
    hash.update('<missing>');
  }
  hash.update('\0');
}

function addTree(hash, root) {
  hash.update(root);
  hash.update('\0');
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true }).sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
  } catch {
    hash.update('<missing>\0');
    return;
  }
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isSymbolicLink()) {
      let target = '<unreadable>';
      try {
        target = readlinkSync(path);
      } catch {}
      hash.update(`L ${path} -> ${target}\0`);
    } else if (entry.isDirectory()) {
      hash.update(`D ${path}\0`);
      addTree(hash, path);
    } else if (entry.isFile()) {
      try {
        const stats = lstatSync(path);
        hash.update(`F ${path} ${stats.size} ${stats.mtimeMs}\0`);
      } catch {
        hash.update(`F ${path} <missing>\0`);
      }
    }
  }
}

export function hasInstalledPlugins(dshHome = dshHomePath()) {
  try {
    const manifest = JSON.parse(readFileSync(join(profileDir(dshHome), 'package.json'), 'utf8'));
    return Object.keys(manifest.dependencies ?? {}).length > 0;
  } catch {
    return false;
  }
}

export function fingerprint(dshHome = dshHomePath(), runtimeArgs = []) {
  const hash = createHash('sha256');
  hash.update('dsh-aot-cache-v1\0');
  hash.update(dshHome);
  hash.update('\0');
  for (const file of COMPAT_FILES) addFile(hash, join(COMPAT_DIR, file));
  for (const file of INSTALL_FILES) addFile(hash, file);
  addStat(hash, '/usr/local/bin/bun');
  addStat(hash, '/usr/local/bin/dsh-aot');
  for (const arg of runtimeArgs) {
    hash.update(arg);
    hash.update('\0');
  }
  for (let index = 0; index + 1 < runtimeArgs.length; index += 1) {
    if (runtimeArgs[index] === '--patch') addFile(hash, runtimeArgs[index + 1], `patch:${runtimeArgs[index + 1]}`);
  }
  const profile = profileDir(dshHome);
  addFile(hash, join(profile, 'package.json'), 'profile:package.json');
  addFile(hash, join(profile, 'cordis.patch.yml'), 'profile:cordis.patch.yml');
  addFile(hash, join(profile, 'node_modules', '.pnpm', 'lock.yaml'), 'profile:lock.yaml');
  addFile(hash, join(profile, 'node_modules', '.modules.yaml'), 'profile:.modules.yaml');
  addFile(hash, join(dshHome, 'cordis.patch.yml'), 'home:cordis.patch.yml');
  addTree(hash, join(profile, 'node_modules'));
  return hash.digest('hex');
}

export function cacheBinary(dshHome = dshHomePath(), runtimeArgs = []) {
  return join(CACHE_ROOT, fingerprint(dshHome, runtimeArgs), 'dsh-aot');
}

export function isExecutable(path) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function pruneCache(keepPath) {
  const keepDir = dirname(keepPath);
  if (dirname(keepDir) !== CACHE_ROOT) return;
  let entries;
  try {
    entries = readdirSync(CACHE_ROOT, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(CACHE_ROOT, entry.name);
    if (path !== keepDir && entry.isDirectory()) rmSync(path, { recursive: true, force: true });
  }
}
