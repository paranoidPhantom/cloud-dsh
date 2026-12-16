import { createServer, request } from 'node:http';

const mount = '/admin/';
const cookiePrefix = 'cloud-admin-';
const dshCookie = /^dsh-auth-[A-Za-z0-9_-]{43}=/;

function upstreamRequest(req) {
  // Only pass the admin DSH session, not the tenant or OAuth cookies.
  const headers = { ...req.headers };
  const cookies = (headers.cookie ?? '').split(';').map(cookie => cookie.trim())
    .filter(cookie => cookie.startsWith(cookiePrefix) && dshCookie.test(cookie.slice(cookiePrefix.length)))
    .map(cookie => cookie.slice(cookiePrefix.length));
  if (cookies.length) headers.cookie = cookies.join('; ');
  else delete headers.cookie;
  return request({ hostname: '127.0.0.1', port: 3081, method: req.method, path: req.url.slice(mount.length - 1), headers });
}

export function createAdminProxy(host, showLaunchPage, ready) {
  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/healthz' && req.socket.remoteAddress === '127.0.0.1') {
      return res.writeHead(ready() ? 204 : 503).end();
    }
    if (req.headers.host !== host) return res.writeHead(403).end();
    if (req.url?.split('?')[0] === '/admin') return res.writeHead(308, { Location: mount }).end();
    if (!req.url?.startsWith(mount)) return res.writeHead(404).end();
    const root = req.method === 'GET' && req.url === mount;
    if (root && !ready()) return showLaunchPage(res, req.headers);

    const upstream = upstreamRequest(req);
    const fail = () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    };
    upstream.on('error', fail);
    res.on('close', () => { if (!res.writableFinished) upstream.destroy(); });
    upstream.on('response', response => {
      response.on('error', fail);
      if (root && [401, 403].includes(response.statusCode)) {
        response.resume();
        return showLaunchPage(res, req.headers);
      }
      const headers = response.headers;
      if (headers['set-cookie']) {
        headers['set-cookie'] = headers['set-cookie'].filter(cookie => dshCookie.test(cookie)).map(cookie => {
          const scoped = cookie.replace(/; Path=\//i, `; Path=${mount}`);
          return cookiePrefix + scoped + (/(?:^|;\s*)Secure(?:;|$)/i.test(scoped) ? '' : '; Secure');
        });
      }
      res.writeHead(response.statusCode, headers);
      response.pipe(res);
    });
    req.pipe(upstream);
  });

  server.on('upgrade', (req, socket, head) => {
    if (req.headers.host !== host || !req.url?.startsWith(mount) || req.headers.upgrade?.toLowerCase() !== 'websocket') {
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    }
    const upstream = upstreamRequest(req);
    socket.on('error', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
    upstream.on('error', () => socket.destroy());
    upstream.on('response', response => {
      response.resume();
      socket.end(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\nConnection: close\r\n\r\n`);
    });
    upstream.on('upgrade', (response, peer, peerHead) => {
      socket.on('close', () => peer.destroy());
      peer.on('error', () => socket.destroy());
      const headers = [];
      for (let i = 0; i < response.rawHeaders.length; i += 2) {
        if (response.rawHeaders[i].toLowerCase() === 'set-cookie') continue;
        headers.push(`${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}\r\n`);
      }
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${headers.join('')}\r\n`);
      if (peerHead.length) socket.write(peerHead);
      if (head.length) peer.write(head);
      socket.pipe(peer).pipe(socket);
    });
    upstream.end();
  });
  return server;
}
