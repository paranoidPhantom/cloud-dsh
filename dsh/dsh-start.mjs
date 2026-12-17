import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import { buttonStyle, workspacePage } from './workspace-page.mjs';

const publicUrl = new URL(process.env.DSH_PUBLIC_URL);
const prefix = `dsh web: ${publicUrl.origin}/?token=`;
let launchPath;

const chromeProfile = await mkdtemp('/tmp/cloud-dsh-chrome-');
await rm('/tmp/cloud-dsh-browser-target', { force: true });
const chrome = spawn('google-chrome-stable', [
  '--headless', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--no-first-run',
  '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9222',
  `--user-data-dir=${chromeProfile}`, '--window-size=1280,800', 'about:blank',
], { stdio: 'ignore' });
let chromeError;
chrome.on('error', error => { chromeError = error; });

async function waitForChrome() {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (chromeError || chrome.exitCode !== null || chrome.signalCode !== null) break;
    const health = await fetch('http://127.0.0.1:9222/json/version', { signal: AbortSignal.timeout(500) })
      .catch(() => undefined);
    if (health) {
      await health.body?.cancel();
      if (health.ok) return;
    }
    await delay(250);
  }
  throw new Error('Chrome failed to start. Check workspace seccomp and host user namespace support.', { cause: chromeError });
}

try {
  await waitForChrome();
} catch (error) {
  chrome.kill();
  await rm(chromeProfile, { recursive: true, force: true });
  throw error;
}

// Forward to DSH's loopback listener under dumb-init. DSH's launcher must see
// --patch before the first web option.
const port = process.env.DSH_PORT || '3080';
const relayProcess = spawn('socat', [
  `TCP-LISTEN:${port},bind=0.0.0.0,reuseaddr,fork`, 'TCP:127.0.0.1:3081',
], { stdio: ['ignore', 'ignore', 'inherit'] });
const child = spawn('dsh', [
  'web', ...process.argv.slice(2), '--patch', '/usr/local/lib/activity.patch.yml',
  '--patch', '/opt/dsh/browser.patch.yml', '--no-open', '--port', '3081',
  '--trusted-host', `localhost:${port}`, '--trusted-host', `127.0.0.1:${port}`,
  '--trusted-host', publicUrl.host, '--public-url', publicUrl.origin,
], {
  stdio: ['inherit', 'pipe', 'pipe'],
});

function relay(input, output) {
  createInterface({ input, crlfDelay: Infinity }).on('line', (line) => {
    const text = stripVTControlCharacters(line).trim();
    if (text.startsWith(prefix)) {
      const token = text.slice(prefix.length);
      if (!launchPath && /^[A-Za-z0-9_-]+$/.test(token)) {
        launchPath = `/?token=${token}`;
        output.write('dsh web: ready at /\n');
      }
      return;
    }
    // Do not relay token-bearing diagnostics, even for an unexpected URL.
    if (!/[?&]token=/i.test(text)) output.write(`${line}\n`);
  });
}

relay(child.stdout, process.stdout);
relay(child.stderr, process.stderr);

// Start a new navigation from a committed same-origin document so DSH's
// SameSite=Strict cookie can be sent after the launch-token exchange.
const launchScript = "window.addEventListener('load', () => location.replace(document.getElementById('continue').href));";

function showLaunchPage(res, headers) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (!launchPath) return res.writeHead(503, { 'Retry-After': '3' }).end('DSH is starting. Reload to retry.');
  workspacePage(res, 200, {
    title: 'Opening your workspace',
    body: `<p class="description">Your private DeepSeek Harness workspace is ready.</p>
<a class="button" id="continue" href="${launchPath}">Continue to workspace</a>`,
    script: launchScript,
    style: buttonStyle,
  });
  console.log('Workspace launch page issued for authenticated Telegram user:', JSON.stringify({
    telegramId: headers['x-forwarded-email'],
    user: headers['x-forwarded-user'],
    username: headers['x-forwarded-preferred-username'],
    groups: headers['x-forwarded-groups'],
  }));
}

// The workspace router sends GET / here after OAuth authentication and ID matching.
// Token exchanges and other routes go directly to DSH.
const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/healthz' && req.socket.remoteAddress === '127.0.0.1') {
    return res.writeHead(launchPath ? 204 : 503).end();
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

server.listen(3082, '0.0.0.0');
chrome.on('close', () => {
  if (child.exitCode === null && child.signalCode === null) {
    console.error('Chrome exited; restarting workspace.');
    child.kill();
  }
  void rm(chromeProfile, { recursive: true, force: true }).catch(() => {});
});
relayProcess.on('error', () => console.error('Could not start DSH port forwarder.'));
relayProcess.on('close', () => {
  if (child.exitCode === null && child.signalCode === null) child.kill();
});
child.on('error', () => console.error('Could not start DSH.'));
child.on('exit', () => { launchPath = undefined; });
child.on('close', (code) => {
  chrome.kill();
  relayProcess.kill();
  server.close();
  server.closeAllConnections();
  process.exitCode = code ?? 1;
});
