import { oauthLoopback } from '../mcp/urls';

export async function forwardOAuth(request: Request, path: string, browser = false) {
  if (!process.env.MCP_OAUTH_DATABASE) {
    return Response.json({ error: 'MCP OAuth is disabled.' }, { status: 404 });
  }
  const headers = new Headers();
  const identity = process.env.IDENTITY_HEADER || 'X-Forwarded-Email';
  const forwarded = ['authorization', 'content-type', 'origin'];
  if (browser) forwarded.push(identity, 'cookie');
  for (const name of forwarded) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const options: RequestInit & { duplex?: 'half' } = {
    headers, method: request.method, redirect: 'manual', signal: request.signal,
  };
  if (request.body) { options.body = request.body; options.duplex = 'half'; }
  try {
    const upstream = await fetch(oauthLoopback + path + new URL(request.url).search, options);
    const responseHeaders = new Headers(upstream.headers);
    // Fetch decodes response bodies; the framework will calculate framing.
    for (const header of ['connection', 'content-encoding', 'content-length', 'transfer-encoding', 'keep-alive']) {
      responseHeaders.delete(header);
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return Response.json({ error: 'OAuth service unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
