import { createConnection } from 'node:net';
import { createWebSocketStream, WebSocketServer } from 'ws';

export function registerBridge(webServer, path, origin) {
  const server = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  const unregister = webServer.registerUpgrade({
    path, auth: 'required',
    handler(req, socket, head, peer) {
      if (peer?.principal.kind !== 'owner' || req.headers.origin !== origin) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      if (server.clients.size >= 4) {
        socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
        return;
      }
      server.handleUpgrade(req, socket, head, ws => {
        const stream = createWebSocketStream(ws);
        const vnc = createConnection({ host: '127.0.0.1', port: 5900 });
        const close = () => {
          vnc.destroy();
          stream.destroy();
        };
        ws.on('close', close);
        stream.on('error', close);
        vnc.on('error', close);
        vnc.on('close', close);
        stream.pipe(vnc).pipe(stream);
      });
    },
  });
  return () => {
    unregister();
    for (const client of server.clients) client.terminate();
    server.close();
  };
}
