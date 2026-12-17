import { writeFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export async function connectMcp(endpoint, cwd) {
  const client = new Client({ name: 'cloud-dsh-browser', version: '1' });
  const transport = new StdioClientTransport({
    command: '/opt/dsh/node_modules/.bin/chrome-devtools-mcp', cwd, stderr: 'ignore',
    args: ['--no-usage-statistics', '--no-performance-crux', '--ws-endpoint', endpoint],
  });
  try {
    await client.connect(transport);
    return client;
  } catch (error) {
    await transport.close();
    throw error;
  }
}

// Discover the pinned server's schemas at image build time, without launching Chrome.
if (process.argv[2] === '--catalog') {
  const client = await connectMcp('ws://127.0.0.1:1');
  try {
    const { tools, nextCursor } = await client.listTools();
    if (nextCursor || !tools.some(tool => tool.name === 'list_pages')) throw new Error('Incomplete Chrome MCP catalog');
    await writeFile(new URL('./tools.json', import.meta.url), JSON.stringify(tools));
  } finally {
    await client.close();
  }
}
