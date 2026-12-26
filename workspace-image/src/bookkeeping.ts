import * as pi from '@deepseek-ai/dsh-llm-pi-ai'
import { Admission, blockers, sleepClaim, type Facts } from './presence'
import { publish, read } from './profile'
import { refreshModels } from './models'
import { notice } from './notice'

const gate = new Admission()
Object.assign(globalThis, { cloudDsh: { gate } })
const dir = process.env.CLOUD_DSH_RUNTIME!
const generation = process.env.CLOUD_DSH_GENERATION!
const seconds = () => Math.floor(Date.now() / 1000)

export const bookkeeping = {
  name: 'cloud-dsh-host',
  apply(ctx: any) {
    // Added by the release-checked hook, absent from upstream's declaration file.
    const { cloudAdapter } = pi as typeof pi & { cloudAdapter: Parameters<typeof refreshModels>[1] }
    ctx.inject(['llm'], (host: any) => refreshModels(host, cloudAdapter))
    ctx.inject(['mcpManager'], (host: any) => {
      host.mcpManager.register('chrome-devtools', {
        transport: 'stdio', command: '/opt/dsh/node_modules/.bin/chrome-devtools-mcp',
        args: ['--headless', '--isolated', '--no-usage-statistics', '--executablePath=/usr/bin/google-chrome-stable', '--chromeArg=--disable-dev-shm-usage'],
      })
    })
    ctx.on('webserver/index-inject', (rows: unknown[]) => rows.push({ kind: 'script', placement: 'body', text: notice }))
    ctx.inject(['webServer'], (host: any) => {
      // Browser callbacks must use the launcher's public origin, not the internal listener.
      host.effect(() => {
        const server = host.webServer
        const origin = process.env.DSH_PUBLIC_URL!
        const previous = Object.getOwnPropertyDescriptor(server, 'getOrigin')
        const getOrigin = () => origin
        server.getOrigin = getOrigin
        return () => {
          if (Object.getOwnPropertyDescriptor(server, 'getOrigin')?.value !== getOrigin) return
          if (previous) Object.defineProperty(server, 'getOrigin', previous)
          else delete server.getOrigin
        }
      })
      host.effect(() => host.webServer.register({
        kind: 'exact', path: '/_cloud-dsh/update', auth: 'required',
        handler(req: any, res: any, peer: any) {
          if (peer?.principal.kind !== 'owner' || req.method !== 'GET') return res.writeHead(403).end()
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify(read(`${dir}/update`)))
        },
      }))
      host.effect(() => host.webServer.register({
        kind: 'exact', path: '/_cloud-dsh/restart', auth: 'required',
        handler(req: any, res: any, peer: any) {
          if (peer?.principal.kind !== 'owner' || req.method !== 'POST' || req.headers.origin !== process.env.DSH_PUBLIC_URL) return res.writeHead(403).end()
          const update = read(`${dir}/update`)
          if (update?.status !== 'staged' || !update.key || req.headers['x-dsh-update'] !== update.key || gate.closed) return res.writeHead(409).end()
          publish(`${dir}/force`, { key: update.key })
          res.writeHead(202).end()
        },
      }))
    })
    ctx.inject(['agents', 'sessions', 'webServer', 'appReady'], monitor)
  },
}

function monitor(ctx: any) {
  const sockets = new Set<unknown>()
  let ready = false
  let busy = false
  let disposed = false
  let last = ''
  let heartbeat = 0

  async function inspect(): Promise<Facts> {
    const schedule = ctx.get('schedule')
    const { items } = schedule ? await schedule.list({ active: true, limit: 1 }) : { items: [] }
    const nextExecutionAt = items.length ? Math.floor(Date.parse(items[0].scheduledAt) / 1000) : null
    if (nextExecutionAt !== null && !Number.isSafeInteger(nextExecutionAt)) throw Error('Invalid schedule')
    const work = blockers({ agents: ctx.agents, sessions: ctx.sessions, jobs: ctx.get('jobs'), terminalController: ctx.get('terminalController') })
    if (!ready) work.push('startup')
    if (gate.active) work.push('active-request')
    if (gate.claim && gate.interrupted === gate.claim.id) work.push('reconnecting')
    return { clients: sockets.size, nextExecutionAt, blockers: work }
  }

  async function tick() {
    if (busy || disposed) return
    busy = true
    try {
      const now = seconds()
      const update = read(`${dir}/update`)
      if (!update) return
      const claim = read('/etc/cloud-dsh/sleep.json')
      if (update.status !== 'restarting') gate.restarting = false
      const ack = await sleepClaim(gate, generation, claim, now, async () => {
        const facts = await inspect()
        if (!['ready', 'failed', 'staged'].includes(read(`${dir}/update`)?.status)) facts.blockers.push('core-update')
        return facts
      }, seconds)
      if (disposed) return
      if (ack) publish('/run/cloud-dsh/sleep-ack.json', ack)
      if (gate.committed && seconds() < gate.claim!.expiresAt) {
        publish(`${dir}/commit`, { ...ack, expiresAt: gate.claim!.expiresAt })
        return
      }
      if (update.status === 'restarting' && !gate.claim) gate.restarting = true
      const facts = await inspect()
      if (disposed) return
      const fingerprint = JSON.stringify([facts, update, ready])
      if (fingerprint !== last || now - heartbeat >= 5 || gate.restarting) {
        publish(`${dir}/facts`, { ...facts, timestamp: now, generation, fenced: gate.restarting ? update.key : null, checked: Date.now() })
        if (update.status === 'compiling' || update.status === 'restarting') facts.blockers.push(update.status)
        publish('/run/cloud-dsh/presence.json', { ...facts, timestamp: now, generation })
        last = fingerprint
        heartbeat = now
      }
    } catch {
      gate.claim = undefined
      if (!disposed) publish(`${dir}/facts`, { generation, timestamp: seconds(), clients: sockets.size, blockers: ['presence-error'], nextExecutionAt: null })
    } finally { busy = false }
  }

  ctx.on('webserver/request', async (req: any, res: any, next: () => Promise<void>) => {
    if (req.url?.split('?')[0] === '/') gate.reconnect()
    if (gate.closed) return res.writeHead(503, { 'retry-after': '2' }).end()
    return gate.run(next)
  }, { prepend: true })
  ctx.on('webserver/upgrade', async (req: any, socket: any, _head: unknown, peer: any, next: () => Promise<void>) => {
    if (gate.closed) {
      if (peer) gate.reconnect()
      socket.destroy()
      void tick()
      return
    }
    if (peer && req.url.split('?')[0] === '/api/remote.mux') {
      sockets.add(socket)
      socket.once('close', () => { sockets.delete(socket); void tick() })
      void tick()
    }
    await next()
  }, { prepend: true })
  ctx.effect(() => ctx.appReady.onReady(() => { ready = true; void tick() }))
  ctx.on('schedule/changed', () => { void tick() })
  ctx.on('agent/status', () => { void tick() }, { global: true })
  ctx.on('plugin-manager/changed', (event: any) => {
    publish(`${dir}/pending`, !!event?.pending)
    publish(`${dir}/changed`, crypto.randomUUID())
  })
  ctx.inject(['jobs'], (host: any) => host.effect(() => host.jobs.events.subscribe({ owners: 'all' }, () => { void tick() })))
  const timer = setInterval(tick, 500)
  ctx.effect(() => () => { disposed = true; clearInterval(timer) })
}
