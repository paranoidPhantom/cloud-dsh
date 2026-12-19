import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { bunCompatPlugin } from './plugin.mjs';
import { PROFILE_NAME } from './cache.mjs';

const INSTALLATION = '/opt/dsh';
const PROBE_PORT = '3097';
const PROBE_TIMEOUT_MS = 60_000;

function sanitize(text) {
  return text.replace(/([?&]token=)[A-Za-z0-9_-]+/g, '$1[redacted]');
}

function createShadowHome(sourceHome, tempRoot) {
  const shadowHome = join(tempRoot, 'home');
  if (!sourceHome) return shadowHome;
  const sourceProfile = join(sourceHome, 'profiles', PROFILE_NAME);
  if (!existsSync(join(sourceProfile, 'package.json'))) return shadowHome;
  const shadowProfile = join(shadowHome, 'profiles', PROFILE_NAME);
  mkdirSync(shadowProfile, { recursive: true });
  for (const name of ['package.json', 'cordis.patch.yml', 'pnpm-workspace.yaml', '.npmrc', 'pnpm-lock.yaml']) {
    const source = join(sourceProfile, name);
    if (existsSync(source)) copyFileSync(source, join(shadowProfile, name));
  }
  const modules = join(sourceProfile, 'node_modules');
  if (existsSync(modules)) symlinkSync(modules, join(shadowProfile, 'node_modules'), 'dir');
  const homePatch = join(sourceHome, 'cordis.patch.yml');
  if (existsSync(homePatch)) copyFileSync(homePatch, join(shadowHome, 'cordis.patch.yml'));
  return shadowHome;
}

async function probePlugins({ shadowHome, runtimeArgs, logPath }) {
  const proc = Bun.spawn([
    '/usr/local/bin/bun',
    '--preload', join(import.meta.dir, 'probe.mjs'),
    join(INSTALLATION, 'node_modules/@deepseek-ai/dsh/lib/bin.js'),
    'web',
    ...runtimeArgs,
    '--patch', '/usr/local/lib/bun.patch.yml',
    '--no-open', '--port', PROBE_PORT,
    '--trusted-host', `localhost:${PROBE_PORT}`,
    '--public-url', `http://localhost:${PROBE_PORT}`,
  ], {
    env: {
      ...process.env,
      DSH_HOME: shadowHome,
      DSH_PUBLIC_URL: `http://localhost:${PROBE_PORT}`,
      DSH_BUN_IMPORT_LOG: logPath,
      CLOUD_DSH_TRACE: '0',
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });

  let stderr = '';
  const stderrDone = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr) stderr += decoder.decode(chunk, { stream: true });
  })();
  let timer;
  const timedOut = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('plugin probe timed out')), PROBE_TIMEOUT_MS);
  });
  const ready = (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of proc.stdout) {
      buffer += decoder.decode(chunk, { stream: true });
      if (buffer.includes('dsh web: http://')) return;
    }
    await stderrDone;
    throw new Error(`plugin probe exited before ready: ${sanitize(stderr).slice(-2000)}`);
  })();

  try {
    await Promise.race([ready, timedOut]);
  } finally {
    clearTimeout(timer);
    proc.kill();
    await Promise.race([proc.exited, Bun.sleep(5000)]);
    if (proc.exitCode === null) proc.kill('SIGKILL');
  }
  await stderrDone;
  if (stderr.includes('failed to import:')) {
    throw new Error(`plugin probe reported import failures: ${sanitize(stderr).slice(-2000)}`);
  }

  const plugins = new Set();
  for (const line of readFileSync(logPath, 'utf8').split('\n')) {
    const raw = line.trim();
    if (!raw) continue;
    let path = raw;
    try {
      path = realpathSync(raw);
    } catch {
      continue;
    }
    if (existsSync(path) && /\.(?:[cm]?[jt]sx?)$/.test(path)) plugins.add(path);
  }
  if (plugins.size === 0) throw new Error('plugin probe recorded no plugin entry points');
  return plugins;
}

async function buildExecutable(plugins, outfile) {
  mkdirSync(dirname(outfile), { recursive: true });
  const tempOutfile = `${outfile}.tmp-${process.pid}`;
  const cwd = process.cwd();
  try {
    process.chdir('/');
    const result = await Bun.build({
      entrypoints: [join(import.meta.dir, 'entry.mjs'), ...[...plugins].sort()],
      plugins: [bunCompatPlugin],
      compile: {
        outfile: tempOutfile,
        aot: true,
        aotAllowCodeFromDisk: true,
      },
    });
    if (!result.success) {
      for (const log of result.logs) console.error(log);
      throw new Error('Bun AOT build failed');
    }
    chmodSync(tempOutfile, 0o755);
    renameSync(tempOutfile, outfile);
  } catch (error) {
    rmSync(tempOutfile, { force: true });
    throw error;
  } finally {
    process.chdir(cwd);
  }
}

function removeStaleTempDirs() {
  const root = tmpdir();
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('dsh-aot-build-')) continue;
    try {
      rmSync(join(root, entry.name), { recursive: true, force: true });
    } catch {}
  }
}

export async function compileAot({ sourceHome, runtimeArgs = [], outfile }) {
  removeStaleTempDirs();
  const tempRoot = mkdtempSync(join(tmpdir(), 'dsh-aot-build-'));
  const logPath = join(tempRoot, 'imports.log');
  try {
    const shadowHome = createShadowHome(sourceHome, tempRoot);
    const plugins = await probePlugins({ shadowHome, runtimeArgs, logPath });
    await buildExecutable(plugins, outfile);
    return plugins.size;
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}
