import { readFile } from 'node:fs/promises';
import { registerBridge } from './bridge.mjs';
import { registerBrowsers } from '../browser-runtime.mjs';

export const inject = ['webServer', 'browserUse', 'agents', 'sessionController', 'sessionPersistence', 'tools', 'workingDirectory'];

const base = '/_cloud-dsh/browser';
const viewer = new URL('./viewer/', import.meta.url);
const types = { 'index.html': 'text/html', 'viewer.css': 'text/css', 'viewer.js': 'text/javascript' };

export async function apply(ctx) {
  const origin = new URL(process.env.DSH_PUBLIC_URL).origin;
  const sessions = await registerBrowsers(ctx);
  ctx.effect(() => registerBridge(ctx, `${base}/ws`, origin, sessions));
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix', path: base, auth: 'required',
    async resource(request, peer) {
      if (peer?.principal.kind !== 'owner') return new Response(null, { status: 403 });
      const path = new URL(request.url).pathname.slice(base.length);
      const file = path === '/' ? 'index.html' : path.slice(1);
      if (!Object.hasOwn(types, file)) return new Response(null, { status: 404 });
      try {
        const data = await readFile(new URL(file, viewer));
        return new Response(data, { headers: {
          'Content-Type': `${types[file]}; charset=utf-8`,
          'Cache-Control': 'no-store',
          'Cross-Origin-Resource-Policy': 'same-origin',
          'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ${origin.replace(/^http/, 'ws')}; frame-ancestors 'self'`,
        } });
      } catch (error) {
        if (error.code === 'ENOENT') return new Response(null, { status: 404 });
        throw error;
      }
    },
  }));
}
