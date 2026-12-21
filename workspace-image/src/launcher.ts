import { spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants, copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { compatible, digest, firstHome, removeAbandonedBuilds, Replacements } from './core'
import { buildKey, cachedBuilds, covers, prune, touch } from './cache'
import { root } from './hooks'
import { finishRemovals, publish, read } from './profile'
import { launchLine, proxy } from './launcher-http'

const { origin, host } = new URL(process.env.DSH_PUBLIC_URL!)
const home = '/dsh-home'
const profile = `${home}/profiles/web`
const runtime = readFileSync('/opt/dsh/runtime', 'utf8')
const cache = '/core-cache'
const dir = mkdtempSync('/tmp/cloud-dsh-')
const now = () => Math.floor(Date.now() / 1000)
const lifetime = new AbortController()
const env = { ...process.env, DSH_HOME: home, DSH_PUBLIC_URL: origin, CLOUD_DSH_DEFAULTS: dir, CLOUD_DSH_RUNTIME: dir }
const defaults = ['global.cordis.yml', 'user.cordis.yml']
for (const name of defaults) {
  const input = `/etc/cloud-dsh/${name}`
  if (existsSync(input)) copyFileSync(input, `${dir}/${name}`)
}
const policyKey = digest([process.env.DSH_TELEMETRY_DISABLED, ...defaults.map(name => {
  const file = `${dir}/${name}`
  return existsSync(file) ? readFileSync(file, 'utf8') : null
})])
let generation = crypto.randomUUID()
let token = ''
let core: ChildProcess | undefined
let changes = new Replacements('')
let waiting: string[] = ['startup']
let current = ''
let names: string[] = []
let deferred = false
let stopping = false
const server = proxy(3080, 3081, () => ({ origin, token, generation, status: changes.status, blockers: waiting }))

function update() {
  publish(`${dir}/update`, { status: changes.status, key: changes.approval, names, deferred })
}

function relay(proc: ChildProcess, launch = false) {
  for (const input of [proc.stdout!, proc.stderr!]) {
    createInterface({ input }).on('line', line => {
      const parsed = launchLine(line, origin)
      if (parsed.token && launch && proc === core && !stopping) token = parsed.token
      if (parsed.line) console.log(parsed.line)
    })
  }
}

// Compiler, discovery and package manager run in their own process groups.
async function run(command: string[], signal = lifetime.signal, cwd = '/home/node') {
  signal.throwIfAborted()
  const workerEnv = { ...env, CLOUD_DSH_LLM_TOKEN: '', CLOUD_DSH_LLM_URL: '' }
  const child = spawn(command[0], command.slice(1), { cwd, detached: true, env: workerEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  relay(child)
  const cancel = () => {
    if (!child.pid) return
    try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
  }
  signal.addEventListener('abort', cancel, { once: true })
  const timeout = setTimeout(cancel, 180000)
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', code => code === 0 ? resolve() : reject(Error(`Workspace helper exited ${code}`)))
    })
    signal.throwIfAborted()
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', cancel)
  }
}

function localBuild(path: unknown): path is string {
  return typeof path === 'string' && path.startsWith(cache + '/') && /^[a-f0-9]{64}$/.test(path.slice(cache.length + 1))
}

const stock = '/opt/dsh/stock'
function usable(path: string) {
  try {
    if (path !== stock && !localBuild(path)) return false
    accessSync(`${path}/core`, constants.X_OK)
    const manifest = read(`${path}/manifest`)
    return compatible(manifest, runtime) && buildKey(runtime, manifest.code) === manifest.composition &&
      (path === stock || path === `${cache}/${manifest.composition}`)
  } catch { return false }
}

function cached() {
  try {
    const record = read(`${cache}/current`)
    if (record && usable(record.path)) return record
  } catch { /* Disposable cache. */ }
}

function start(path: string) {
  lifetime.signal.throwIfAborted()
  current = path
  if (localBuild(path)) touch(path)
  names = []
  deferred = false
  activated = false
  waiting = ['startup']
  generation = crypto.randomUUID()
  token = ''
  changes = new Replacements(read(`${path}/manifest`).composition)
  update()
  const child = core = spawn(`${path}/core`, [
    'web', '--patch', '/usr/local/lib/bun.patch.yml', '--no-open', '--port', '3081',
    '--trusted-host', host, '--public-url', origin,
  ], { env: { ...env, CLOUD_DSH_GENERATION: generation }, stdio: ['ignore', 'pipe', 'pipe'] })
  relay(child, true)
  child.once('error', () => void exit(1))
  child.once('close', () => { if (core === child) void exit(1) })
}

let draining: Promise<void> | undefined
function stop(signal: NodeJS.Signals = 'SIGTERM') {
  if (draining) return draining
  token = ''
  const child = core
  core = undefined
  if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) return
  draining = new Promise<void>(resolve => {
    const timeout = setTimeout(() => child.kill('SIGKILL'), 30000)
    child.once('close', () => { clearTimeout(timeout); resolve() })
    child.kill(signal)
  }).finally(() => { draining = undefined })
  return draining
}

async function exit(code: number, signal?: NodeJS.Signals) {
  if (stopping) return
  stopping = true
  lifetime.abort()
  await stop(signal)
  server.stop(true)
  rmSync(dir, { recursive: true, force: true })
  process.exit(code)
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void exit(0, signal))

const inputs = [
  'package.json', 'compatibility.json', 'cordis.patch.yml', 'pnpm-lock.yaml',
  'node_modules/.modules.yaml', '.cloud-removals.json', '../../cordis.patch.yml',
]
function stamp() {
  return digest([policyKey, ...inputs.map(name => {
    const path = join(profile, name)
    const stat = statSync(path, { throwIfNoEntry: false })
    return [stat?.ino, stat?.mtimeMs, stat?.size]
  })])
}

const remove = () => finishRemovals(profile, name => run(['pnpm', 'remove', name], lifetime.signal, profile))
let revision = ''
let lastEvent: string | undefined
let controller: AbortController | undefined
let pending: Promise<void> = Promise.resolve()
let activated = false

async function stillApproved(path: string) {
  const graph = `${dir}/restart-graph`
  try {
    await run(['bun', '--no-install', `${root}/discover.ts`, graph], lifetime.signal, dir)
    const plan = read(graph)
    return revision === stamp() && lastEvent === read(`${dir}/changed`) && usable(path) &&
      covers(read(`${path}/manifest`).code, plan.required, plan.available)
  } catch (error) {
    if (!stopping) console.error('Unable to verify staged core:', error)
    return false
  } finally { rmSync(graph, { force: true }) }
}

async function rebuild(signal: AbortSignal, stampAtStart: string) {
  const graph = `${dir}/graph-${crypto.randomUUID()}`
  let out = ''
  try {
    await run(['bun', '--no-install', `${root}/discover.ts`, graph], signal, dir)
    if (signal.aborted || stampAtStart !== stamp() || lastEvent !== read(`${dir}/changed`)) return
    const plan = read(graph)
    if (plan.composition !== buildKey(runtime, plan.code)) throw Error('Invalid build key')
    const target = `${cache}/${plan.composition}`
    const previous = cached()?.path
    const candidates = [current, target, previous, stock, ...cachedBuilds(cache)]
    const hit = candidates.find(path => path && usable(path) &&
      covers(read(`${path}/manifest`).code, plan.required, plan.available))
    if (!core && hit) return start(hit)
    const active = current ? read(`${current}/manifest`) : undefined
    const changed = plan.required.filter((path: string) => active?.code[path] !== plan.code[path])
    names = [...new Set<string>(changed.map((path: string) => plan.names[path]))]
    const desired = hit ? read(`${hit}/manifest`).composition : plan.composition
    const build = changes.request(desired)
    update()
    if (!build) {
      activated = false
      return
    }
    try {
      if (!hit) {
        out = mkdtempSync(`${cache}/build-`)
        await run(['bun', '--no-install', `${root}/compile.ts`, graph, out], AbortSignal.any([signal, build.signal]), dir)
        if (signal.aborted || stampAtStart !== stamp() || lastEvent !== read(`${dir}/changed`)) return
        // A linked plugin can change without touching the profile or lockfile.
        await run(['bun', '--no-install', `${root}/discover.ts`, graph], signal, dir)
        if (signal.aborted || stampAtStart !== stamp() || lastEvent !== read(`${dir}/changed`)) return
        if (read(graph).composition !== desired) { revision = ''; return }
        if (target === current) throw Error('Refusing to overwrite the running core')
        rmSync(target, { recursive: true, force: true })
        renameSync(out, target)
        out = ''
      }
      const path = hit ?? target
      if (!usable(path)) throw Error('Invalid workspace build')
      if (!changes.stage(build, path)) return
      if (localBuild(path)) touch(path)
      prune(cache, [current, path, previous])
      if (!core) return start(path)
      update()
    } catch (error) {
      changes.fail(build)
      if (!signal.aborted && !core && stampAtStart === stamp()) {
        const fallback = previous && covers(read(`${previous}/manifest`).code, [], plan.available) ? previous : stock
        if (usable(fallback)) start(fallback)
      }
      throw error
    }
  } finally {
    if (out) rmSync(out, { recursive: true, force: true })
    rmSync(graph, { force: true })
  }
}

function checkChanges() {
  const input = stamp()
  const event = read(`${dir}/changed`)
  if (input === revision && event === lastEvent) return
  lastEvent = event
  revision = input
  controller?.abort()
  controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, lifetime.signal])
  names = []
  deferred = !!read(`${dir}/pending`)
  changes.request(`scanning-${input}`)
  update()
  pending = pending.then(async () => {
    if (signal.aborted) return
    try { await rebuild(signal, input) }
    catch (error) {
      if (signal.aborted || input !== stamp() || event !== read(`${dir}/changed`)) return
      console.error('Workspace build failed:', error)
      // Discovery may fail before any custom inputs can be validated.
      if (!core && usable(stock)) start(stock)
      changes.status = 'failed'
      update()
      if (!core) await exit(1)
    }
  })
}

async function supervise() {
  const config = '/etc/cloud-dsh/config.yml'
  const policy = existsSync(config) ? Bun.YAML.parse(readFileSync(config, 'utf8')) as { defaultPlugins?: string[] } : {}
  const boot = () => publish('/run/cloud-dsh/presence.json', { generation, timestamp: now(), clients: 0, blockers: ['startup'], nextExecutionAt: null })
  boot()
  const heartbeat = setInterval(() => { if (!token) boot() }, 5000)
  await firstHome(home, policy.defaultPlugins ?? [], spec => run([`${stock}/core`, 'plugin', '--profile', 'web', 'add', spec]))
  await remove()
  removeAbandonedBuilds(cache)
  prune(cache, [cached()?.path])
  let fenceStarted = 0
  while (!stopping) {
    const commit = read(`${dir}/commit`)
    const input = read('/etc/cloud-dsh/sleep.json')
    const claim = input?.generation === generation && input.expiresAt > now() ? input : undefined
    if (commit?.accepted && commit.generation === generation && claim?.id === commit.id && claim.phase === 'commit' && claim.expiresAt === commit.expiresAt) return exit(0)
    checkChanges()
    const facts = read(`${dir}/facts`)
    if (token && facts?.generation === generation && facts.timestamp >= now() - 5) {
      if (!activated && !facts.blockers.includes('startup') && !facts.blockers.includes('presence-error')) {
        publish(`${cache}/current`, { path: current })
        activated = true
      }
      waiting = [...facts.blockers]
      if (facts.nextExecutionAt !== null && facts.nextExecutionAt <= now() + 30) waiting.push('imminent schedule')
      const force = changes.approved(read(`${dir}/force`)?.key)
      if (!claim && changes.status === 'staged' && force) {
        changes.status = 'restarting'
        fenceStarted = Date.now()
        update()
      } else if (changes.status === 'restarting' && changes.staged && facts.fenced === changes.approval) {
        if (claim || !force) {
          changes.status = 'staged'
          update()
        } else if (facts.checked >= fenceStarted && revision === stamp() && lastEvent === read(`${dir}/changed`)) {
          const staged = changes.staged
          if (!await stillApproved(staged)) {
            if (stopping) return
            revision = ''
            checkChanges()
            continue
          }
          await stop()
          await remove()
          rmSync(`${dir}/force`, { force: true })
          rmSync(`${dir}/pending`, { force: true })
          // Reuse wake discovery, including revalidation after deferred package removals.
          current = ''
          generation = crypto.randomUUID()
          changes = new Replacements('')
          revision = ''
        }
      }
    }
    await Bun.sleep(250)
  }
  clearInterval(heartbeat)
}

supervise().catch(error => { console.error('Workspace launcher failed:', error); void exit(1) })
