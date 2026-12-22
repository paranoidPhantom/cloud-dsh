import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdminMcp } from './tools';
import { scopes } from './urls';

test('MCP exposes the admin tools with scoped edits, redaction and conflict checks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'admin-mcp-test-'));
  const previous = process.env.CONFIG_DIR;
  process.env.CONFIG_DIR = dir;
  writeFileSync(join(dir, 'allowed_ids'), '123\n456\n');
  mkdirSync(join(dir, 'controller'));
  mkdirSync(join(dir, 'llm-proxy'));
  writeFileSync(join(dir, 'llm-proxy/global.config.yml'), JSON.stringify({
    upstreams: { gateway: { baseURL: 'https://example.test/v1', headers: { Authorization: 'Bearer private-value' } } },
    vproviders: {},
  }));
  try {
    async function rpc(method: string, params: object = {}, permissions: string[] = [...scopes], modern = false) {
      const handler = createAdminMcp({ uid: '123', scopes: permissions }, scope => `Bearer scope="${scope}"`);
      const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' });
      if (modern) {
        headers.set('MCP-Protocol-Version', '2026-07-28');
        headers.set('Mcp-Method', method);
        if ('name' in params) headers.set('Mcp-Name', String(params.name));
        params = { ...params, _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1.0.0' },
          'io.modelcontextprotocol/clientCapabilities': {},
        } };
      } else {
        headers.set('MCP-Protocol-Version', '2025-11-25');
      }
      const response = await handler.fetch(new Request('https://dsh.example.test/api/mcp', {
        method: 'POST', headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }));
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      const data = (await response.text()).split('\n').find(line => line.startsWith('data: '));
      await handler.close();
      return JSON.parse(data!.slice(6)).result;
    }
    const initialized = await rpc('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'test', version: '1.0.0' }, capabilities: {} });
    expect(initialized.protocolVersion).toBe('2025-11-25');
    const discovered = await rpc('server/discover', {}, [...scopes], true);
    expect(discovered.supportedVersions).toContain('2026-07-28');
    const list = await rpc('tools/list');
    expect(list.tools).toHaveLength(16);
    const modernList = await rpc('tools/list', {}, [...scopes], true);
    expect(modernList.tools.map((tool: { name: string }) => tool.name)).toEqual(list.tools.map((tool: { name: string }) => tool.name));
    expect(list.tools.find((tool: { name: string }) => tool.name === 'get_usage').annotations.readOnlyHint).toBe(true);
    expect(list.tools.find((tool: { name: string }) => tool.name === 'revoke_user').annotations.destructiveHint).toBe(true);
    const catalog = await rpc('tools/call', { name: 'get_inference_catalog', arguments: {} });
    expect(JSON.stringify(catalog)).not.toContain('private-value');
    expect(catalog.structuredContent.data.upstreams[0].headers).toBeNull();
    const users = await rpc('tools/call', { name: 'list_users', arguments: {} });
    const modernUsers = await rpc('tools/call', { name: 'list_users', arguments: {} }, ['admin:read'], true);
    expect(modernUsers.structuredContent).toEqual(users.structuredContent);
    const { version } = users.structuredContent.data;
    const operation = { name: 'admit_user', arguments: { uid: '789', version } };
    expect((await rpc('tools/call', operation, ['admin:read'])).isError).toBe(true);
    expect((await rpc('tools/call', operation)).structuredContent).toEqual({ saved: true });
    expect((await rpc('tools/call', operation)).content[0].text).toContain('changed');
    const next = await rpc('tools/call', { name: 'list_users', arguments: {} });
    expect(next.structuredContent.data.users).toContain('789');
    writeFileSync(join(dir, 'allowed_ids'), '456\n123\n');
    expect((await rpc('tools/call', { name: 'list_users', arguments: {} })).isError).toBe(true);
  } finally {
    if (previous === undefined) delete process.env.CONFIG_DIR; else process.env.CONFIG_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
