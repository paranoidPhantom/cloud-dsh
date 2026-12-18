import { createServer } from 'node:http';
import { performance } from 'node:perf_hooks';
import { createTrace, tracePath } from './trace.mjs';

const trace = createTrace('dsh');
trace('plugin.loaded');
const startupRequestLimit = 100;
let tracedRequests = 0;

function traceStartupRequest(event, fields) {
  if (tracedRequests >= startupRequestLimit) return;
  tracedRequests++;
  trace(event, fields);
}

export const inject = ['agents', 'appReady', 'jobs', 'schedule', 'sessions', 'terminalController', 'webServer'];

const idleMs = 300_000;
const drainMs = 30_000;
const readOnlyCalls = new Set(['list', 'search', 'page', 'projections', 'get', 'state']);

export function apply(ctx) {
  trace('plugin.apply');
  let ready = false;
  let lastActivity = performance.now();
  let lastActivityReason = 'recent-startup';
  let requests = 0;
  let drainingUntil = 0;
  const touch = reason => {
    lastActivity = performance.now();
    lastActivityReason = reason;
  };
  const draining = () => performance.now() < drainingUntil;

  ctx.effect(() => ctx.appReady.onReady(() => { ready = true; touch('recent-startup'); trace('app.ready'); }));
  ctx.on('agent/status', () => touch('recent-turn'), { global: true });
  ctx.effect(() => ctx.jobs.events.subscribe({ owners: 'all' }, event => {
    if (event.type === 'registered' || event.type === 'settled') touch('recent-job');
  }));

  ctx.on('webserver/request', async (req, res, next) => {
    traceStartupRequest('http.request', { method: req.method, path: tracePath(req.url), ready });
    if (draining()) {
      res.writeHead(503, { 'Cache-Control': 'no-store', 'Retry-After': '3' }).end();
      return;
    }
    const root = req.method === 'GET' && req.url?.split('?')[0] === '/';
    requests++;
    if (root) touch('recent-navigation');
    try { await next(); } finally { requests--; }
  }, { prepend: true });

  ctx.on('connection/request', async (req, res, next) => {
    traceStartupRequest('rpc.request', { method: req.method, path: tracePath(req.url), ready });
    const operation = req.url?.split('?')[0]?.split('/').at(-1);
    const counts = req.method === 'POST' && !readOnlyCalls.has(operation);
    if (counts) touch('recent-rpc');
    try { await next(); } finally { if (counts) touch('recent-rpc'); }
  });

  ctx.on('webserver/upgrade', async (_req, socket, _head, _peer, next) => {
    traceStartupRequest('http.upgrade', { path: tracePath(_req.url), ready });
    if (draining()) socket.destroy();
    else await next();
  }, { prepend: true });

  const origin = new URL(process.env.DSH_PUBLIC_URL).origin;
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/_cloud-dsh/browser/activity', auth: 'required',
    handler(req, res, peer) {
      if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();
      if (peer?.principal.kind !== 'owner' || req.headers.origin !== origin) return res.writeHead(403).end();
      touch('recent-browser-input');
      res.writeHead(204).end();
    },
  }));

  function busyReason() {
    const agents = ctx.agents.list();
    const ids = new Set([...agents.map(agent => agent.id), ...ctx.sessions.list().map(session => session.id)]);
    const liveJob = job => job.status === 'running' || job.status === 'stopping';
    for (const agent of agents) {
      if (agent.status === 'running') return 'running-turn';
      if (agent.inbox.nextTurn.length > 0 ||
        agent.inbox.nextStep.some(message => message.source.kind === 'user')) return 'queued-input';
    }
    if (ctx.jobs.list().some(liveJob)) return 'active-job';
    for (const id of ids) {
      if (ctx.jobs.list(id).some(liveJob)) return 'active-job';
      if (ctx.terminalController.list(id).some(terminal => terminal.state === 'running')) return 'open-terminal';
    }
  }

  function idleWindowReason() {
    if (!ready) return 'not-ready';
    if (draining()) return 'draining';
    if (requests) return 'active-request';
    if (performance.now() - lastActivity < idleMs) return lastActivityReason;
  }

  ctx.effect(() => {
    const server = createServer(async (req, res) => {
      if (req.method !== 'POST' || req.url !== '/idle/claim') return res.writeHead(404).end();
      const awake = reason => res.writeHead(409, { 'X-Workspace-Activity': reason }).end();
      try {
        const reason = idleWindowReason();
        if (reason) return awake(reason);
        const { total } = await ctx.schedule.list({ active: true, limit: 1 });
        if (total !== 0) return awake(total > 0 ? 'active-schedule' : 'unknown-schedule');
        const blocker = idleWindowReason() ?? busyReason();
        if (blocker) return awake(blocker);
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
