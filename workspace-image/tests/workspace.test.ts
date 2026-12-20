import { expect, test } from 'bun:test'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Admission, blockers, sleepClaim } from '../src/presence'
import { discover, managedAdapters } from '../src/models'
import { composition, compatible, Replacements, firstHome, removeAbandonedBuilds } from '../src/core'
import { launchLine, proxy } from '../src/launcher-http'

const idle = { clients: 0, blockers: [], nextExecutionAt: 150 }
const claim = { generation: 'g', id: 'a', phase: 'request' as const, expiresAt: 110 }

test('sleep fences before inspection, accepts only the same generation and commit, releases on expiry', async () => {
  const gate = new Admission()
  const inspect = async () => {
    expect(gate.closed).toBe(true)
    return idle
  }
  const tick = (input: unknown, now = 100) => sleepClaim(gate, 'g', input, now, inspect)
  expect(await tick({ ...claim, generation: 'old' })).toBeUndefined()
  expect(await tick({ ...claim, phase: 'commit' })).toBeUndefined()
  expect(gate.closed).toBe(false)
  expect(await tick(claim)).toEqual({ generation: 'g', id: 'a', accepted: true, nextExecutionAt: 150 })
  expect(gate.closed).toBe(true)
  expect(await tick({ ...claim, phase: 'commit' }, 102)).toMatchObject({ accepted: true })
  expect(gate.committed).toBe(true)
  await tick(claim, 110)
  expect(gate.closed).toBe(false)
})

test('client, work, imminent schedule and scheduler changes before commit veto sleep', async () => {
  for (const change of [{ clients: 1 }, { blockers: ['compile'] }, { nextExecutionAt: 130 }]) {
    const gate = new Admission()
    expect(await sleepClaim(gate, 'g', claim, 100, async () => ({ ...idle, ...change }))).toMatchObject({ accepted: false })
    expect(gate.closed).toBe(false)
  }
  const gate = new Admission()
  await sleepClaim(gate, 'g', claim, 100, async () => idle)
  const result = await sleepClaim(gate, 'g', { ...claim, phase: 'commit' }, 101, async () => ({ ...idle, nextExecutionAt: 180 }))
  expect(result).toMatchObject({ accepted: false, nextExecutionAt: 180 })
  expect(gate.closed).toBe(false)
})

test('a scheduler read cannot extend the ten-second claim or accept after a reconnect', async () => {
  const gate = new Admission()
  expect(await sleepClaim(gate, 'g', claim, 100, async () => idle, () => 111)).toMatchObject({ accepted: false })
  expect(gate.closed).toBe(false)
  const next = { ...claim, id: 'b', expiresAt: 121 }
  expect((await sleepClaim(gate, 'g', next, 111, async () => idle))?.accepted).toBe(true)
  gate.reconnect()
  expect(await sleepClaim(gate, 'g', { ...next, phase: 'commit' }, 113, async () => idle)).toMatchObject({ accepted: false })
  expect(gate.closed).toBe(false)
})

test('a repeated request cannot revise the agreed wake time or revive a rejected claim', async () => {
  const gate = new Admission()
  const tick = (nextExecutionAt: number, phase = 'request') =>
    sleepClaim(gate, 'g', { ...claim, phase }, 101, async () => ({ ...idle, nextExecutionAt }))
  expect((await tick(180))?.accepted).toBe(true)
  expect((await tick(150))?.accepted).toBe(false)
  expect(gate.closed).toBe(false)
  expect((await tick(150))?.accepted).toBe(false)
  expect(await tick(150, 'commit')).toBeUndefined()
  expect((await sleepClaim(gate, 'g', { ...claim, id: 'b' }, 102, async () => idle))?.accepted).toBe(true)
})

test('restart approval is single-use and bound to a staged build, including recompiles of the same graph', () => {
  const changes = new Replacements('initial')
  const first = changes.request('next')!
  changes.stage(first, '/one')
  expect(changes.approved('/one')).toBe(true)
  changes.request('initial')
  expect(changes.approved('/one')).toBe(false)
  changes.stage(changes.request('next')!, '/two')
  expect(changes.approved('/one')).toBe(false)
})

test('active shells, pending turns and unsettled jobs count even without a browser', () => {
  const ctx = {
    sessions: { list: () => [{ id: 'saved' }] },
    agents: { list: () => [{ id: 'live', inbox: { nextTurn: [1], nextStep: [] } }] },
    terminalController: { list: (id: string) => id === 'saved' ? [{ state: 'running' }] : [] },
    jobs: { list: () => [{ status: 'stopping' }] },
  }
  expect(blockers(ctx).sort()).toEqual(['active-job', 'open-terminal', 'queued-input'])
})

test('disabling optional terminal or job plugins does not disable presence', () => {
  const ctx = {
    sessions: { list: () => [] },
    agents: { list: () => [{ id: 'live', status: 'running', inbox: { nextTurn: [], nextStep: [] } }] },
  }
  expect(blockers(ctx)).toEqual(['running-turn'])
})

test('an expired fence opens even while the schedule read is outstanding', async () => {
  const gate = new Admission()
  let now = 100
  const result = await sleepClaim(gate, 'g', claim, now, async () => {
    expect(gate.closed).toBe(true)
    now = 110
    expect(gate.closed).toBe(false)
    return idle
  }, () => now)
  expect(result?.accepted).toBe(false)
})

test('discovery uses workspace bearer, atomic route refresh, withdrawal; no personal settings mutation', async () => {
  const calls: string[] = []
  const model = { id: 'fast', name: 'Fast', contextWindow: 32000 }
  const profile = { displayName: 'Std', api: 'openai-completions', apiKeyEnv: 'CLOUD_DSH_LLM_TOKEN', baseURL: 'http://proxy/standard/v1', models: [model] }
  let providers: Record<string, typeof profile> = { standard: profile }
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
    calls.push(`${new URL(req.url).pathname} ${req.headers.get('authorization')}`)
    return Response.json({ providers })
  } })
  try {
    const published: string[][] = []
    let profiles: any
    const publish = managedAdapters({ registerAdapter(routes: string[], adapter: unknown) {
      published.push(routes)
      profiles = adapter
      return Object.assign(() => published.push([]), { replace: (next: string[]) => published.push(next) })
    } }, get => get)
    const refresh = async () => publish(await discover(server.url.origin, 'workspace'))
    await refresh()
    expect(calls).toEqual(['/vproviders Bearer workspace'])
    const [route] = published[0]
    expect(route).not.toBe('standard')
    expect(profiles()[route].models).toEqual([model])
    await refresh()
    expect(published).toHaveLength(1)
    providers.standard.models[0].name = 'Updated'
    await refresh()
    expect(profiles()[route].models[0].name).toBe('Updated')
    providers = {}
    await refresh()
    expect(published).toEqual([[route], [route], []])
  } finally { server.stop(true) }
})

test('plugin set, not model or status configuration, determines composition; missing assets invalidate cache', () => {
  const rows = [{ id: 'adapter', name: 'custom', config: { model: 'a' }, disabled: false }]
  const original = composition(rows, '1')
  rows[0].config.model = 'b'
  expect(composition(rows, '1')).toBe(original)
  rows[0].disabled = true
  expect(composition(rows, '1')).not.toBe(original)
  const cache = { runtime: 'v1', composition: original, resources: [import.meta.path] }
  expect(compatible(cache, 'v1')).toBe(true)
  expect(compatible(cache, 'v2')).toBe(false)
  expect(compatible({ ...cache, resources: ['/missing/client.js'] }, 'v1')).toBe(false)
})

test('late builds cannot stage, failed compile keeps serving, idle browsers allow activation', () => {
  const changes = new Replacements('running')
  const first = changes.request('installed')!
  const second = changes.request('disabled')!
  expect(first.signal.aborted).toBe(true)
  expect(changes.stage(first, 'obsolete')).toBe(false)
  expect(changes.stage(second, 'latest')).toBe(true)
  expect(changes.canStart({ ...idle, blockers: ['open-terminal'] }, 100)).toBe(false)
  expect(changes.canStart({ ...idle, clients: 1 }, 100)).toBe(true)
  expect(changes.canStart({ ...idle, nextExecutionAt: 125 }, 100)).toBe(false)
  const third = changes.request('another')!
  expect(changes.canStart(idle, 100)).toBe(false)
  changes.fail(third)
  expect(changes.active).toBe('running')
  expect(changes.status).toBe('failed')
})

test('after interrupted replacement only the last successful build and unrelated files survive', () => {
  const cache = mkdtempSync(join(tmpdir(), 'cores-'))
  try {
    const current = join(cache, 'build-current')
    const partial = join(cache, 'build-interrupted')
    mkdirSync(current)
    mkdirSync(partial)
    writeFileSync(join(current, 'core'), 'working')
    writeFileSync(join(cache, 'notes'), 'unrelated')
    removeAbandonedBuilds(cache, current)
    expect(readFileSync(join(current, 'core'), 'utf8')).toBe('working')
    expect(readFileSync(join(cache, 'notes'), 'utf8')).toBe('unrelated')
    expect(existsSync(partial)).toBe(false)
  } finally { rmSync(cache, { recursive: true }) }
})

test('starter plugins attempted once, failures isolated, existing homes never seeded', async () => {
  const home = mkdtempSync(join(tmpdir(), 'starters-'))
  const attempted: string[] = []
  const start = () => firstHome(home, ['bad', 'ok'], async spec => {
    attempted.push(spec)
    if (spec === 'bad') throw Error('unavailable')
  })
  try {
    await start()
    await start()
    expect(attempted).toEqual(['bad', 'ok'])
    const existing = join(home, 'existing')
    mkdirSync(existing)
    writeFileSync(join(existing, 'cordis.patch.yml'), '[]')
    await firstHome(existing, ['unexpected'], async spec => { attempted.push(spec) })
    expect(attempted).toEqual(['bad', 'ok'])
    expect(readFileSync(join(existing, 'cordis.patch.yml'), 'utf8')).toBe('[]')
  } finally { rmSync(home, { recursive: true }) }
})

test('launcher hides token-bearing diagnostics and rotates browser access on replacement', async () => {
  expect(launchLine('failure https://other/?token=hidden', 'http://localhost')).toEqual({})
  expect(launchLine('dsh web: http://localhost/?token=abc', 'http://localhost')).toEqual({ token: 'abc' })
  let token = ''
  const upstream = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
    if (req.headers.get('cookie') === 'session=valid') return new Response('workspace')
    if (new URL(req.url).searchParams.get('token') === token) return new Response(null, { status: 302, headers: { location: './', 'set-cookie': 'session=valid; HttpOnly' } })
    return new Response(null, { status: 401 })
  } })
  const server = proxy(0, upstream.port!, () => ({ token, generation: token ? 'g' : '' }))
  try {
    const url = `http://127.0.0.1:${server.port}`
    expect((await fetch(url + '/_cloud-dsh/route-ready')).status).toBe(503)
    for (token of ['first-token', 'second-token']) {
      expect((await fetch(url + '/_cloud-dsh/route-ready')).status).toBe(200)
      const result = await fetch(url, { redirect: 'manual' })
      expect(result.headers.get('set-cookie')).toContain('session=valid')
      expect(await result.text()).not.toContain(token)
      expect(await (await fetch(url, { headers: { cookie: 'session=valid' } })).text()).toBe('workspace')
    }
  } finally { server.stop(true); upstream.stop(true) }
})

test('HTTPS browser cookies are secure behind the HTTP ingress and probes tolerate internal hosts', async () => {
  const upstream = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
    if (!new URL(req.url).searchParams.has('token')) return new Response(null, { status: 401 })
    return new Response(null, { status: 303, headers: { 'set-cookie': 'browser=test; Path=/; HttpOnly; SameSite=Strict' } })
  } })
  const server = proxy(0, upstream.port!, () => ({ origin: 'https://workspace.example', token: 'test', generation: 'g' }))
  try {
    const url = `http://127.0.0.1:${server.port}`
    expect((await fetch(url + '/_cloud-dsh/status')).status).toBe(200)
    expect((await fetch(url)).status).toBe(403)
    const result = await fetch(url, { headers: { host: 'workspace.example' } })
    expect(result.headers.get('set-cookie')).toContain('Secure')
  } finally { server.stop(true); upstream.stop(true) }
})

test('reconnecting mux forwards browser cookie, origin and binary frames', async () => {
  const upstream = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req, server) {
    if (req.headers.get('cookie') === 'session=valid' && req.headers.get('origin') === 'http://localhost' && server.upgrade(req)) return
    return new Response(null, { status: 403 })
  }, websocket: { message(socket, data) { socket.send(data) } } })
  const server = proxy(0, upstream.port!, () => ({ token: 'secret', generation: 'g' }))
  try {
    for (let i = 0; i < 2; i++) {
      const socket = new WebSocket(`ws://127.0.0.1:${server.port}/api/remote.mux`, {
        headers: { cookie: 'session=valid', origin: 'http://localhost' },
      })
      socket.binaryType = 'arraybuffer'
      const reply = await new Promise<ArrayBuffer>((resolve, reject) => {
        socket.onopen = () => socket.send(new Uint8Array([i, 9]))
        socket.onmessage = event => resolve(event.data)
        socket.onclose = () => reject(Error('closed'))
        socket.onerror = reject
      })
      socket.close()
      expect([...new Uint8Array(reply)]).toEqual([i, 9])
    }
  } finally { server.stop(true); upstream.stop(true) }
})
