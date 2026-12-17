// Test-only DSH plugin. Mount in a disposable container, never a user's workspace.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir, writeFile } from 'node:fs/promises';

export const inject = ['agents', 'appReady', 'tools', 'sessionController'];

export function apply(ctx) {
  ctx.effect(() => ctx.appReady.onReady(() => {
    void test(ctx).catch(error => console.error('Browser test failed:', error))
      .finally(() => writeFile('/tmp/browser-chat-test', 'done'));
  }));
}

async function test(ctx) {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<body style="height:300vh"><input style="width:100%;height:80vh" oninput="document.title=this.value"></body>`);
  });
  server.listen(8765, '127.0.0.1');
  const restore = process.env.TEST_RESTORE;
  const profiles = '/dsh-home/browser-profiles';
  const agents = [];
  for (const name of ['alice', 'bob', 'third']) {
    const sessionId = `test-${name}`;
    const handle = restore ? await ctx.sessionController.resolveAgent(sessionId)
      : await ctx.agents.create({ sessionId, meta: { cwd: '/home/node' } });
    assert.ok(handle.agent);
    agents.push(handle);
  }
  if (!restore) assert.equal((await readdir(profiles)).length, 0);
  async function tool(index, name, args = {}) {
    const result = await ctx.tools.execute({ agent: agents[index].agent, signal: AbortSignal.timeout(30000),
      calls: [{ type: 'tool-call', name: `mcp__chrome-devtools-mcp__${name}`, id: crypto.randomUUID(), arguments: JSON.stringify(args) }] });
    const { isError, content } = result.results[0].result;
    assert.equal(isError, false, JSON.stringify(content));
    return content[0].text;
  }
  const firstPage = pages => Number(pages.match(/^(\d+):/m)?.[1]);
  await Promise.all(['alice', 'bob'].map(async (name, i) => {
    const url = `http://127.0.0.1:8765/${name}`;
    const initial = await tool(i, 'list_pages');
    const pageId = firstPage(initial);
    assert.ok(pageId, initial);
    if (!restore) {
      await tool(i, 'navigate_page', { pageId, url });
      await tool(i, 'evaluate_script', { pageId, function: `() => {document.cookie='chat=${name}; Max-Age=3600';localStorage.chat='${name}'}` });
    }
    const pages = await tool(i, 'list_pages');
    assert.ok(pages.includes(url), pages);
    assert.ok(!pages.includes(i ? '/alice' : '/bob'));
    const state = await tool(i, 'evaluate_script', { pageId, function: '() => document.cookie + ":" + localStorage.chat' });
    assert.ok(state.includes(`chat=${name}:${name}`), state);
  }));
  const endpoint = name => readFile(`${profiles}/${Buffer.from(`test-${name}`).toString('base64url')}/DevToolsActivePort`, 'utf8');
  const alice = await endpoint('alice');
  const bob = await endpoint('bob');
  await tool(0, 'list_pages');
  const third = await tool(2, 'list_pages');
  assert.doesNotMatch(third, /\/alice|\/bob/);
  if (!restore) await tool(2, 'navigate_page', { pageId: firstPage(third), url: 'http://127.0.0.1:8765/third' });
  assert.equal(await endpoint('alice'), alice);
  const restored = await tool(1, 'list_pages');
  assert.match(restored, /\/bob/);
  assert.notEqual(await endpoint('bob'), bob);
  const state = await tool(1, 'evaluate_script', { pageId: firstPage(restored), function: '() => document.cookie + ":" + localStorage.chat' });
  assert.match(state, /chat=bob:bob/);
  assert.equal((await readdir(profiles)).length, 3);
  console.log('Browser chats passed:', restore ? 'restored' : 'fresh');
}
