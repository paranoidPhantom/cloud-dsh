import { forwardOAuth } from '@/lib/oauth/bridge';
import { authorizationMetadataPath } from '@/lib/mcp/urls';

const notFound = () => new Response(null, {
  status: 404, headers: { 'Content-Security-Policy': "frame-ancestors 'none'" },
});

async function route(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path: [route, id, ...rest] } = await context.params;
  if (rest.length || (id && !/^[A-Za-z0-9_-]+$/.test(id))) return notFound();
  const browser = route === 'authorize' || route === 'consent';
  if (browser || (!id && ['token', 'register', 'revoke', 'jwks'].includes(route))) {
    const response = await forwardOAuth(request, `/admin/oauth/${route}${id ? `/${id}` : ''}`, browser);
    if (browser && !response.headers.has('Content-Security-Policy')) {
      response.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
    }
    return response;
  }
  if (route === 'server-metadata' && !id && request.method === 'GET') {
    return forwardOAuth(request, authorizationMetadataPath);
  }
  return notFound();
}

export { route as GET, route as POST };
