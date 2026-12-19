import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bunCompatPlugin } from './plugin.mjs';

const dir = mkdtempSync(join(tmpdir(), 'dsh-aot-'));
const importsPath = join(dir, 'imports.log');
const port = '3097';

function sanitize(text) {
  return text.replace(/([?&]token=)[A-Za-z0-9_-]+/g, '$1[redacted]');
}

try {
  const proc = Bun.spawn([
    '/usr/local/bin/bun',
    '--preload', join(import.meta.dir, 'probe.mjs'),
    '/opt/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js',
    'web',
    '--patch', '/usr/local/lib/bun.patch.yml',
    '--no-open', '--port', port,
    '--trusted-host', `localhost:${port}`,
    '--public-url', `http://localhost:${port}`,
  ], {
    env: {
      ...process.env,
      DSH_HOME: join(dir, 'home'),
      DSH_PUBLIC_URL: `http://localhost:${port}`,
      DSH_BUN_IMPORT_LOG: importsPath,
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
    timer = setTimeout(() => reject(new Error('plugin probe timed out')), 60000);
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

  const plugins = new Set();
  for (const line of readFileSync(importsPath, 'utf8').split('\n')) {
    const path = line.trim();
    if (path && existsSync(path)) plugins.add(path);
  }
  if (plugins.size === 0) throw new Error('plugin probe recorded no plugin entry points');

  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, 'entry.mjs'), ...[...plugins].sort()],
    plugins: [bunCompatPlugin],
    compile: {
      outfile: '/usr/local/bin/dsh-aot',
      aot: true,
      aotAllowCodeFromDisk: true,
    },
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    process.exitCode = 1;
  } else {
    console.log(`dsh-aot: compiled ${plugins.size} plugin entry points`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
