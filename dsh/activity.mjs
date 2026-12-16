import { createServer } from 'node:http';
import { performance } from 'node:perf_hooks';

export const inject = ['agents', 'appReady', 'jobs', 'schedule', 'sessions', 'terminalController', 'webServer'];

const idleMs = 60_000;
const drainMs = 30_000;
const readOnlyCalls = new Set(['list', 'search', 'page', 'projections', 'get', 'state']);

export function apply(ctx) {
  let ready = false;
  let lastActivity = performance.now();
  let requests = 0;
  let drainingUntil = 0;
  const touch = () => { lastActivity = performance.now(); };
  const draining = () => performance.now() < drainingUntil;

  ctx.effect(() => ctx.appReady.onReady(() => { ready = true; touch(); }));
  ctx.on('agent/status', touch, { global: true });
  ctx.effect(() => ctx.jobs.events.subscribe({ owners: 'all' }, event => {
    if (event.type === 'registered' || event.type === 'settled') touch();
  }));

  ctx.on('webserver/request', async (req, res, next) => {
    if (draining()) {
      res.writeHead(503, { 'Cache-Control': 'no-store', 'Retry-After': '3' }).end();
      return;
    }
    const root = req.method === 'GET' && req.url?.split('?')[0] === '/';
    requests++;
    if (root) touch();
    try { await next(); } finally { requests--; }
  }, { prepend: true });

  ctx.on('connection/request', async (req, res, next) => {
    const operation = req.url?.split('?')[0]?.split('.').at(-1);
    const counts = req.method === 'POST' && !readOnlyCalls.has(operation);
    if (counts) touch();
    try { await next(); } finally { if (counts) touch(); }
  });

  ctx.on('webserver/upgrade', async (_req, socket, _head, _peer, next) => {
    if (draining()) socket.destroy();
    else await next();
  }, { prepend: true });

  function busy() {
    const agents = ctx.agents.list();
    const ids = new Set([...agents.map(agent => agent.id), ...ctx.sessions.list().map(session => session.id)]);
    const liveJob = job => job.status === 'running' || job.status === 'stopping';
    if (agents.some(agent => agent.status === 'running' || agent.inbox.nextTurn.length > 0 ||
        agent.inbox.nextStep.some(message => message.source.kind === 'user'))) return true;
    if (ctx.jobs.list().some(liveJob)) return true;
    for (const id of ids) {
      if (ctx.jobs.list(id).some(liveJob) || ctx.terminalController.list(id).some(terminal => terminal.state === 'running')) return true;
    }
    return false;
  }

  ctx.effect(() => {
    const server = createServer(async (req, res) => {
      if (req.method !== 'POST' || req.url !== '/idle/claim') return res.writeHead(404).end();
      try {
        if (!ready || draining() || requests || performance.now() - lastActivity < idleMs) return res.writeHead(409).end();
        const { total } = await ctx.schedule.list({ active: true, limit: 1 });
        if (total !== 0 || draining() || requests || performance.now() - lastActivity < idleMs || busy()) {
          return res.writeHead(409).end();
        }
        // Fence incoming work between the idle observation and Docker stopping us.
        drainingUntil = performance.now() + drainMs;
        res.writeHead(204).end();
      } catch {
        res.writeHead(503).end();
      }
    });
    server.on('error', () => console.error('Workspace activity probe unavailable.'));
    server.listen(3083, '127.0.0.1');
    return () => { server.close(); server.closeAllConnections(); };
  });
}
