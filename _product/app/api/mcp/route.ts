import { z } from 'zod';
import { AdminError, requireAdministrator } from '@/lib/admin';
import { uid } from '@/lib/schema';
import { createAdminMcp } from '@/lib/mcp/tools';
import { mcpUrls, scopes, type AdminScope } from '@/lib/mcp/urls';
import { forwardOAuth } from '@/lib/oauth/bridge';

const verified = z.object({ uid, clientId: z.string(), scopes: z.array(z.enum(scopes)), expiresAt: z.number() });
const noStore = { 'Cache-Control': 'no-store' };

async function route(request: Request) {
  const origin = process.env.ADMIN_ORIGIN;
  if (!origin || !process.env.MCP_OAUTH_DATABASE) return new Response(null, { status: 404 });
  const urls = mcpUrls(origin);
  function challenge(scope: string, error = '') {
    return `Bearer resource_metadata="${urls.resourceMetadata}", scope="${scope}"${error}`;
  }
  const originHeader = request.headers.get('origin');
  if (originHeader !== null && originHeader !== origin) {
    return Response.json({ error: 'Invalid request origin.' }, { status: 403, headers: noStore });
  }
  const bearer = request.headers.get('authorization');
  const unauthorized = () => new Response(null, {
    status: 401,
    headers: { ...noStore, 'WWW-Authenticate': challenge(scopes.join(' '), bearer ? ', error="invalid_token"' : '') },
  });
  if (!bearer || !/^Bearer [A-Za-z0-9_-]{1,256}$/i.test(bearer)) return unauthorized();
  const verification = await forwardOAuth(new Request(urls.resource, { method: 'POST', headers: { authorization: bearer } }), '/internal/verify');
  if (verification.status === 401) return unauthorized();
  const identity = verified.safeParse(verification.ok ? await verification.json().catch(() => null) : null);
  if (!identity.success) return Response.json({ error: 'OAuth service unavailable.' }, { status: 503, headers: noStore });
  try {
    requireAdministrator(identity.data.uid);
  } catch (error) {
    const status = error instanceof AdminError ? error.status : 503;
    return Response.json({ error: status === 403 ? 'Administrator access required.' : 'Admission registry unavailable.' }, { status, headers: noStore });
  }
  const insufficient = (scope: AdminScope) => challenge(scope, ', error="insufficient_scope", error_description="This connection was not granted the required permission."');
  const handler = createAdminMcp(identity.data, insufficient);
  const response = await handler.fetch(request);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export { route as GET, route as POST, route as DELETE };
