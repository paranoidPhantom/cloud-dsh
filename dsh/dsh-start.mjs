import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { createInterface } from 'node:readline';
import { stripVTControlCharacters } from 'node:util';
import { cacheBinary, dshHomePath, hasInstalledPlugins, isExecutable } from './bun-compat/cache.mjs';
import { createTrace } from './trace.mjs';
import { buttonStyle, workspacePage } from './workspace-page.mjs';

const trace = createTrace('workspace');
trace('entrypoint.start');
const publicUrl = new URL(process.env.DSH_PUBLIC_URL);
const prefix = `dsh web: ${publicUrl.origin}/?token=`;
let launchPath;

// Forward to DSH's loopback listener under dumb-init. DSH's launcher must see
// --patch before the first web option.
const port = process.env.DSH_PORT || '3080';
const relayProcess = spawn('socat', [
  `TCP-LISTEN:${port},bind=0.0.0.0,reuseaddr,fork`, 'TCP:127.0.0.1:3081',
], { stdio: ['ignore', 'ignore', 'inherit'] });
const dshStartedAt = performance.now();
const useBun = process.env.DSH_RUNTIME === 'bun';
const bunPatches = ['--patch', '/usr/local/lib/bun.patch.yml'];
const nodePatches = ['--patch', '/usr/local/lib/activity.patch.yml', '--patch', '/opt/dsh/browser.patch.yml'];
const runtimeArgs = process.argv.slice(2);
const compileTimeoutMs = 180_000;
let child;
let compileProcess;
let shuttingDown = false;
let cleanedUp = false;
let server;

function relay(input, output) {
  createInterface({ input, crlfDelay: Infinity }).on('line', (line) => {
    const text = stripVTControlCharacters(line).trim();
    if (text.startsWith(prefix)) {
      const token = text.slice(prefix.length);
      if (!launchPath && /^[A-Za-z0-9_-]+$/.test(token)) {
        launchPath = `/?token=${token}`;
        trace('dsh.launch_token', { durationMs: Math.round(performance.now() - dshStartedAt) });
        output.write('dsh web: ready at /\n');
      }
      return;
    }
    // Do not relay token-bearing diagnostics, even for an unexpected URL.
    if (!/[?&]token=/i.test(text)) output.write(`${line}\n`);
  });
}

function spawnDsh(command, patches) {
  child = spawn(command, [
    'web', ...runtimeArgs, ...patches,
    '--no-open', '--port', '3081',
    '--trusted-host', `localhost:${port}`, '--trusted-host', `127.0.0.1:${port}`,
    '--trusted-host', publicUrl.host, '--public-url', publicUrl.origin,
  ], {
    stdio: ['inherit', 'pipe', 'pipe'],
  });
  trace('dsh.spawn', { port: 3081, wrapperPort: port });
  relay(child.stdout, process.stdout);
  relay(child.stderr, process.stderr);
  child.on('error', err => {
    trace('dsh.spawn_error', { errorCode: err.code });
    console.error('Could not start DSH.');
  });
  child.on('exit', (code, signal) => {
    launchPath = undefined;
    trace('dsh.exit', { code, signal });
  });
  child.on('close', (code) => cleanup(code ?? 1));
}

function cleanup(code) {
  if (cleanedUp) return;
  cleanedUp = true;
  relayProcess.kill();
  server.close();
  server.closeAllConnections();
  process.exitCode = code;
}

function killCompile(signal) {
  if (!compileProcess) return;
  try {
    process.kill(-compileProcess.pid, signal);
  } catch {
    try {
      compileProcess.kill(signal);
    } catch {}
  }
}

function runCompile(outfile) {
  return new Promise((resolve) => {
    compileProcess = spawn('/usr/local/bin/bun', [
      '/usr/local/lib/bun-compat/startup.mjs', outfile, ...runtimeArgs,
    ], {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    trace('dsh.aot_compile.start');
    relay(compileProcess.stdout, process.stdout);
    relay(compileProcess.stderr, process.stderr);
    const timer = setTimeout(() => {
      trace('dsh.aot_compile.timeout');
      killCompile('SIGKILL');
    }, compileTimeoutMs);
    let finished = false;
    const finish = (ok, details = {}) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      compileProcess = undefined;
      trace('dsh.aot_compile.exit', { ...details, ok });
      resolve(ok);
    };
    compileProcess.on('error', err => finish(false, { errorCode: err.code }));
    compileProcess.on('close', (code, signal) => finish(code === 0 && isExecutable(outfile), { code, signal }));
  });
}

async function startDsh() {
  let command = 'dsh';
  let patches = nodePatches;
  if (useBun) {
    command = '/usr/local/bin/dsh-aot';
    patches = bunPatches;
    const home = dshHomePath();
    let needsCompile = false;
    let cached;
    try {
      needsCompile = hasInstalledPlugins(home);
      if (needsCompile) {
        cached = cacheBinary(home, runtimeArgs);
        if (isExecutable(cached)) {
          command = cached;
        } else {
          trace('dsh.aot_compile.required');
          const compiled = await runCompile(cached);
          if (shuttingDown) return cleanup(0);
          if (compiled && isExecutable(cached)) {
            trace('dsh.aot_compile.ready');
            command = cached;
          } else {
            trace('dsh.aot_compile.fallback');
            console.error('Bun AOT compile for installed plugins failed; falling back to Node runtime.');
            command = 'dsh';
            patches = nodePatches;
          }
        }
      }
    } catch (err) {
      if (needsCompile) {
        trace('dsh.aot_compile.error', { errorCode: err?.code });
        console.error('Bun AOT compile for installed plugins failed; falling back to Node runtime.');
        command = 'dsh';
        patches = nodePatches;
      } else {
        trace('dsh.aot_cache.error', { errorCode: err?.code });
        command = '/usr/local/bin/dsh-aot';
        patches = bunPatches;
      }
    }
  }
  if (shuttingDown) return cleanup(0);
  spawnDsh(command, patches);
}

// Start a new navigation from a committed same-origin document so DSH's
// SameSite=Strict cookie can be sent after the launch-token exchange.
const launchScript = "window.addEventListener('load', () => location.replace(document.getElementById('continue').href));";

function showLaunchPage(res, headers) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (!launchPath) {
    trace('launch.page.served', { httpStatus: 503 });
    return res.writeHead(503, { 'Retry-After': '3' }).end('DSH is starting. Reload to retry.');
  }
  workspacePage(res, 200, {
    title: 'Opening your workspace',
    body: `<p class="description">Your private DeepSeek Harness workspace is ready.</p>
<a class="button" id="continue" href="${launchPath}">Continue to workspace</a>`,
    script: launchScript,
    style: buttonStyle,
  });
  trace('launch.page.served', { httpStatus: 200 });
  console.log('Workspace launch page issued for authenticated Telegram user:', JSON.stringify({
    telegramId: headers['x-forwarded-email'],
    user: headers['x-forwarded-user'],
    username: headers['x-forwarded-preferred-username'],
    groups: headers['x-forwarded-groups'],
  }));
}

// The workspace router sends GET / here after OAuth authentication and ID matching.
// Token exchanges and other routes go directly to DSH.
let healthReadyLogged = false;
server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/healthz' && req.socket.remoteAddress === '127.0.0.1') {
    const ready = Boolean(launchPath);
    if (ready && !healthReadyLogged) {
      healthReadyLogged = true;
      trace('healthz.ready', { port: 3082 });
    }
    return res.writeHead(ready ? 204 : 503).end();
  }
  if (req.method === 'GET' && req.url === '/_cloud-dsh/route-ready' && req.headers.host === publicUrl.host) {
    return res.writeHead(launchPath ? 204 : 503, { 'Cache-Control': 'no-store' }).end();
  }
  if (req.url?.split('?')[0] !== '/') return res.writeHead(404).end();
  if (req.method !== 'GET') return res.writeHead(405, { Allow: 'GET' }).end();
  if (req.headers.host !== publicUrl.host) return res.writeHead(403).end();
  if (req.url === '/' && !launchPath) return showLaunchPage(res, req.headers);

  const upstream = request({ hostname: '127.0.0.1', port: 3081, path: req.url, headers: req.headers });
  const fail = () => {
    if (res.headersSent) res.destroy();
    else res.writeHead(502).end();
  };
  upstream.on('error', fail);
  upstream.setTimeout(5000, () => upstream.destroy());
  res.on('close', () => { if (!res.writableFinished) upstream.destroy(); });
  upstream.on('response', (response) => {
    response.on('error', fail);
    if (req.url === '/' && [401, 403].includes(response.statusCode)) {
      response.resume();
      return showLaunchPage(res, req.headers);
    }
    res.writeHead(response.statusCode, response.headers);
    response.pipe(res);
  });
  req.pipe(upstream);
});

server.listen(3082, '0.0.0.0', () => trace('http.listening', { port: 3082 }));
// DSH owns browser shutdown along with the web server. Forward container signals so
// its plugin cleanup runs before persistent profiles are reused.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    shuttingDown = true;
    killCompile(signal);
    if (child && child.exitCode === null && child.signalCode === null) child.kill(signal);
    else if (!compileProcess && !child) cleanup(0);
  });
}
relayProcess.on('error', () => console.error('Could not start DSH port forwarder.'));
relayProcess.on('close', () => {
  shuttingDown = true;
  killCompile('SIGTERM');
  if (child && child.exitCode === null && child.signalCode === null) child.kill();
  else if (!compileProcess && !child) cleanup(1);
});
startDsh();
