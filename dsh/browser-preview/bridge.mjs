import { WebSocketServer, WebSocket } from 'ws';
import { streamPage } from './stream.mjs';

export function registerBridge(ctx, path, origin, sessions) {
  const server = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  const unregister = ctx.webServer.registerUpgrade({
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
       const requestUrl = new URL(req.url, origin);
       const chats = requestUrl.searchParams.getAll('chat');
      const chat = chats.length === 1 ? chats[0] : undefined;
      server.handleUpgrade(req, socket, head, async ws => {
        ws.on('error', () => ws.terminate());
        try {
          if (!chat || chat.length > 256) return ws.close(4404, 'Select a chat first.');
          const result = await ctx.sessionController.resolveAgent(chat);
          if (!('agent' in result) || result.agent.id !== chat) return ws.close(4404, 'Chat unavailable.');
          const { agent } = result;
          if (ws.readyState !== WebSocket.OPEN) return;
          const session = await sessions.get(agent);
          const slot = await session.acquire();
           const width = Number(requestUrl.searchParams.get('width'));
           const height = Number(requestUrl.searchParams.get('height'));
           if (ws.readyState === WebSocket.OPEN) await streamPage(ws, slot, { width, height });
        } catch {
          ws.close(1011, 'Could not open chat browser.');
        }
      });
    },
  });
  return () => {
    unregister();
    for (const client of server.clients) client.terminate();
    server.close();
  };
}
