export async function register() {
  const database = process.env.MCP_OAUTH_DATABASE;
  if (process.env.NEXT_RUNTIME !== 'nodejs' || !database) return;
  const origin = process.env.ADMIN_ORIGIN;
  if (!origin) throw new Error('ADMIN_ORIGIN is required for MCP OAuth.');
  const { createOAuthServer } = await import('./lib/oauth/server');
  const server = createOAuthServer(origin, database);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(3100, '127.0.0.1', resolve);
  });
}
