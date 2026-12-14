import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { createInterface } from 'node:readline';
import { stripVTControlCharacters } from 'node:util';

const publicUrl = new URL(process.env.DSH_PUBLIC_URL);
const prefix = `dsh web: ${publicUrl.origin}/?token=`;
const authRequired = Buffer.from('dsh web authentication required; reopen the URL printed by dsh web.\n');
let launchPath;

// Forward to DSH's loopback listener under dumb-init. DSH's launcher must see
// --patch before the first web option.
const port = process.env.DSH_PORT || '3080';
const relayProcess = spawn('socat', [
  `TCP-LISTEN:${port},bind=0.0.0.0,reuseaddr,fork`, 'TCP:127.0.0.1:3081',
], { stdio: ['ignore', 'ignore', 'inherit'] });
const child = spawn('dsh', [
  'web', ...process.argv.slice(2), '--no-open', '--port', '3081',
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

function redirectToLaunch(res, headers) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (!launchPath) return res.writeHead(503, { 'Retry-After': '3' }).end('DSH is starting. Reload to retry.');
  res.writeHead(303, { Location: launchPath }).end();
  console.log('Workspace redirect issued for authenticated Telegram user:', JSON.stringify({
    telegramId: headers['x-forwarded-email'],
    user: headers['x-forwarded-user'],
    username: headers['x-forwarded-preferred-username'],
    groups: headers['x-forwarded-groups'],
  }));
}

// The workspace router sends GET / here after OAuth authentication and ID matching.
// Token exchanges and other routes go directly to DSH.
const server = createServer((req, res) => {
  if (req.url?.split('?')[0] !== '/') return res.writeHead(404).end();
  if (req.method !== 'GET') return res.writeHead(405, { Allow: 'GET' }).end();
  if (req.headers.host !== publicUrl.host) return res.writeHead(403).end();
  if (req.url === '/' && !launchPath) return redirectToLaunch(res, req.headers);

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
    const passHeaders = () => res.writeHead(response.statusCode, response.headers);
    if (req.url !== '/' || response.statusCode !== 401
      || response.headers['content-type'] !== 'text/plain; charset=utf-8') {
      passHeaders();
      response.pipe(res);
      return;
    }

    // Match DSH's session rejection without buffering arbitrary 401 bodies.
    let body = Buffer.alloc(0);
    response.on('data', function check(chunk) {
      if (body.length + chunk.length <= authRequired.length) {
        body = Buffer.concat([body, chunk]);
        return;
      }
      response.off('data', check);
      passHeaders();
      res.write(body);
      res.write(chunk);
      response.pipe(res);
    });
    response.on('end', () => {
      if (res.headersSent) return;
      if (body.equals(authRequired)) return redirectToLaunch(res, req.headers);
      passHeaders().end(body);
    });
  });
  req.pipe(upstream);
});

server.listen(3082, '0.0.0.0');
relayProcess.on('error', () => console.error('Could not start DSH port forwarder.'));
relayProcess.on('close', () => {
  if (child.exitCode === null && child.signalCode === null) child.kill();
});
child.on('error', () => console.error('Could not start DSH.'));
child.on('exit', () => { launchPath = undefined; });
child.on('close', (code) => {
  relayProcess.kill();
  server.close();
  server.closeAllConnections();
  process.exitCode = code ?? 1;
});
