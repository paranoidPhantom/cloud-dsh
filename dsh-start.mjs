import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { stripVTControlCharacters } from 'node:util';

const publicUrl = new URL(process.env.DSH_PUBLIC_URL);
const prefix = `dsh web: ${publicUrl.origin}/?token=`;
let launchPath;

// Keep the upstream entrypoint and its shutdown handling under dumb-init.
const child = spawn('/usr/local/bin/docker-entrypoint.sh', process.argv.slice(2), {
  stdio: ['inherit', 'pipe', 'pipe'],
});

function relay(input, output) {
  createInterface({ input, crlfDelay: Infinity }).on('line', (line) => {
    const text = stripVTControlCharacters(line).trim();
    if (text.startsWith(prefix)) {
      const token = text.slice(prefix.length);
      if (!launchPath && /^[A-Za-z0-9_-]+$/.test(token)) {
        launchPath = `/?token=${token}`;
        output.write('dsh web: ready at /start\n');
      }
      return;
    }
    // Do not relay token-bearing diagnostics, even for an unexpected URL.
    if (!/[?&]token=/i.test(text)) output.write(`${line}\n`);
  });
}

relay(child.stdout, process.stdout);
relay(child.stderr, process.stderr);

// The workspace router sends /start here after OAuth authentication and ID matching.
const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.url !== '/start') return res.writeHead(404).end();
  if (req.method !== 'GET') return res.writeHead(405, { Allow: 'GET' }).end();
  if (req.headers.host !== publicUrl.host) return res.writeHead(403).end();
  if (!launchPath) return res.writeHead(503, { 'Retry-After': '3' }).end('DSH is starting. Reload to retry.');
  res.writeHead(303, { Location: launchPath }).end();
});

server.listen(3082, '0.0.0.0');
child.on('error', () => console.error('Could not start DSH entrypoint.'));
child.on('exit', () => { launchPath = undefined; });
child.on('close', (code) => {
  server.close();
  server.closeAllConnections();
  process.exitCode = code ?? 1;
});
