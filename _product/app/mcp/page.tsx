import { headers } from 'next/headers';
import { forbidden, notFound } from 'next/navigation';
import { authorize } from '@/lib/admin';
import { mcpUrls } from '@/lib/mcp/urls';
import { Connections } from '@/components/connections';

export default async function McpPage() {
  try { authorize(await headers()); } catch { forbidden(); }
  const origin = process.env.ADMIN_ORIGIN;
  if (!origin || !process.env.MCP_OAUTH_DATABASE) notFound();
  return <main className="mx-auto max-w-3xl space-y-5 px-4 py-8">
    <a href="/admin/" className="underline">Back to admin</a>
    <h1 className="text-2xl font-semibold">MCP</h1>
    <Connections url={mcpUrls(origin).resource} />
  </main>;
}
