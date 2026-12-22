import { mcpUrls, scopes } from '@/lib/mcp/urls';

export function GET() {
  const origin = process.env.ADMIN_ORIGIN;
  if (!origin || !process.env.MCP_OAUTH_DATABASE) return new Response(null, { status: 404 });
  const { resource, issuer } = mcpUrls(origin);
  return Response.json({ resource, authorization_servers: [issuer], bearer_methods_supported: ['header'], scopes_supported: scopes });
}
