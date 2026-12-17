import { mkdir, readdir, readlink, rm } from 'node:fs/promises';
import { hostname } from 'node:os';
import { launch } from 'puppeteer-core';
import { SessionResources } from '@deepseek-ai/dsh-experimental-browser-use-runtime';
import { createMcpToolDefinition } from '@deepseek-ai/dsh-mcp-client';
import { connectMcp } from './browser-preview/mcp.mjs';
import tools from './browser-preview/tools.json' with { type: 'json' };

const root = `${process.env.DSH_HOME}/browser-profiles`;
const provider = 'chrome-devtools-mcp';
export const capacity = 'Two browsers already active. Unload another chat and retry.';
const profileName = id => Buffer.from(id).toString('base64url');

// A session/disposed event only means unloaded. Check durable storage before removing anything.
async function prune(ctx, name) {
  const id = Buffer.from(name, 'base64url').toString();
  if (!id || profileName(id) !== name || ctx.agents.get(id)) return;
  if (await ctx.sessionPersistence.stat(id) === undefined && !ctx.agents.get(id)) {
    await rm(`${root}/${name}`, { recursive: true, force: true });
  }
}

async function clearStaleLock(userDataDir) {
  const owner = await readlink(`${userDataDir}/SingletonLock`).catch(() => undefined);
  if (!/^[a-f0-9]{12}-\d+$/.test(owner) || owner.startsWith(`${hostname()}-`)) return;
  await Promise.all(['SingletonLock', 'SingletonCookie', 'SingletonSocket']
    .map(file => rm(`${userDataDir}/${file}`, { force: true })));
}

export async function registerBrowsers(ctx) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  for (const name of await readdir(root)) await prune(ctx, name);
  ctx.on('session/disposed', session => prune(ctx, profileName(session.id)));
  const releaseProvider = ctx.browserUse.register(provider);
  const active = new Set();
  const sessions = new SessionResources(ctx, {
    label: provider, exclusive: false,
    async open(agent, signal) {
      const name = profileName(agent.id);
      const userDataDir = `${root}/${name}`;
      let startup;
      let client;
      async function start() {
        if (active.has(name) || active.size >= 2) throw new Error(capacity);
        active.add(name);
        try {
          const fresh = await mkdir(userDataDir, { recursive: true, mode: 0o700 });
          // A killed predecessor can leave the previous container's hostname lock behind.
          await clearStaleLock(userDataDir);
          signal.throwIfAborted();
          const browser = await launch({
            executablePath: '/usr/bin/google-chrome-stable', userDataDir, headless: true,
            defaultViewport: null, ignoreDefaultArgs: fresh ? [] : ['about:blank'],
            handleSIGTERM: false, handleSIGINT: false,
            args: ['--restore-last-session', '--window-size=1280,800', '--disable-dev-shm-usage',
              '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check'],
          });
          browser.once('disconnected', () => {
            startup = undefined;
            active.delete(name);
            void client?.then(mcp => mcp.close()).catch(() => {});
            client = undefined;
          });
          return browser;
        } catch (error) {
          active.delete(name);
          throw error;
        }
      }
      const value = {
        async browser() {
          signal.throwIfAborted();
          startup ??= start().catch(error => { startup = undefined; throw error; });
          const browser = await startup;
          signal.throwIfAborted();
          return browser;
        },
        async call(tool, args, cancel) {
          const browser = await this.browser();
          const cwd = await ctx.workingDirectory.ensure(agent, cancel);
          if (!browser.connected) throw new Error('Browser disconnected. Retry.');
          client ??= connectMcp(browser.wsEndpoint(), cwd).catch(error => { client = undefined; throw error; });
          const mcp = await client;
          return mcp.callTool({ name: tool.name, arguments: args }, { signal: cancel, toolDefinition: tool });
        },
      };
      return { value, async close() {
        const browser = await startup?.catch(() => undefined);
        const mcp = await client?.catch(() => undefined);
        await Promise.all([mcp?.close(), browser?.close()]);
      } };
    },
  });
  ctx.effect(() => async () => {
    await sessions.dispose();
    await releaseProvider();
  });
  for (const tool of tools) {
    ctx.tools.register(createMcpToolDefinition(ctx, {
      ...tool, name: `mcp__${provider}__${tool.name}`, rawName: tool.name,
      call(args, execution) {
        if (!execution.agent) throw new Error('Browser tools require a live chat.');
        return sessions.run(execution.agent, execution.signal, (session, signal) => session.call(tool, args, signal));
      },
    }));
  }
  return sessions;
}
