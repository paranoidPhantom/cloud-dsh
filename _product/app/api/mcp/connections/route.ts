import { forwardOAuth } from '@/lib/oauth/bridge';

function route(request: Request) {
  return forwardOAuth(request, '/internal/connections', true);
}

export { route as GET, route as POST };
