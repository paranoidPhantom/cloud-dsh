import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export const inject = ['webServer'];

export function apply(ctx) {
  let client;
  let capturing = false;
  let nextCapture = 0;
  const headers = { 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' };

  async function connect() {
    const connection = new Client({ name: 'cloud-dsh-browser-preview', version: '1.0.0' });
    connection.onclose = () => { if (client === connection) client = undefined; };
    client = connection;
    await connection.connect(new StdioClientTransport({
      command: process.execPath,
      args: [
        '/opt/dsh/node_modules/chrome-devtools-mcp/build/src/bin/chrome-devtools-mcp.js',
        '--browser-url=http://127.0.0.1:9222', '--screenshot-max-width=640', '--screenshot-max-height=400',
        '--no-usage-statistics', '--no-performance-crux',
      ],
      env: { CLOUD_DSH_BROWSER_PREVIEW: '1', CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1' },
      stderr: 'ignore',
    }), { timeout: 5000 });
    return connection;
  }

  ctx.effect(() => () => client?.close());
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/_cloud-dsh/browser-frame', auth: 'required',
    async resource(request, peer) {
      if (peer?.principal.kind !== 'owner') return new Response(null, { status: 403, headers });
      if (request.method !== 'GET' || capturing || performance.now() < nextCapture) {
        return new Response(null, { status: 204, headers });
      }
      capturing = true;
      nextCapture = performance.now() + 1000;
      try {
        const target = await readFile('/tmp/cloud-dsh-browser-target', 'utf8').catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (!target || !/^[A-Fa-f0-9]{32}$/.test(target)) return new Response(null, { status: 204, headers });

        const connection = client ?? await connect();
        const result = await connection.callTool({
          name: 'take_screenshot', arguments: { previewTarget: target, format: 'jpeg', quality: 60 },
        }, undefined, { timeout: 5000, signal: request.signal });
        const image = !result.isError && result.content.find(item => item.type === 'image' && item.mimeType === 'image/jpeg');
        if (!image) return new Response(null, { status: 204, headers });
        return new Response(Buffer.from(image.data, 'base64'), { headers: { ...headers, 'Content-Type': 'image/jpeg' } });
      } catch {
        const connection = client;
        client = undefined;
        await connection?.close().catch(() => {});
        return new Response(null, { status: 503, headers });
      } finally {
        capturing = false;
      }
    },
  }));
}
