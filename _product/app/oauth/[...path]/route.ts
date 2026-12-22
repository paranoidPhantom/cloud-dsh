import { forwardOAuth } from '@/lib/oauth/bridge';
import { authorizationMetadataPath } from '@/lib/mcp/urls';

async function route(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path: [route, id, ...rest] } = await context.params;
  if (rest.length || (id && !/^[A-Za-z0-9_-]+$/.test(id))) return new Response(null, { status: 404 });
  const browser = route === 'authorize' || route === 'consent';
  if (browser || (!id && ['token', 'register', 'revoke', 'jwks'].includes(route))) {
    return forwardOAuth(request, `/admin/oauth/${route}${id ? `/${id}` : ''}`, browser);
  }
  if (route === 'server-metadata' && !id && request.method === 'GET') {
    return forwardOAuth(request, authorizationMetadataPath);
  }
  return new Response(null, { status: 404 });
}

export { route as GET, route as POST };
