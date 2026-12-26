import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { composeEntries, loadProfile, loadProfileDirectory, readProfilePatches, PROFILE_COMPATIBILITY_FILENAME } from '@deepseek-ai/dsh-app-boot'
import { OPTIONAL_BUNDLES } from '@deepseek-ai/dsh-official-bundles'
import { bunCompatPlugin } from '/usr/local/lib/bun-compat/plugin.mjs'
import { digest, pluginExports, plugins } from './core'
import { inspector } from './hooks'
import { buildKey, cachedBuilds, type Code } from './cache'
import { publish, read, restorePaths } from './profile'

const home = '/dsh-home'
const profile = `${home}/profiles/web`
const anchor = '/opt/dsh/node_modules/@deepseek-ai/dsh/package.json'
const overlay = '/usr/local/lib/bun.patch.yml'
const buildingStock = process.argv[3] === '--stock'
const runtime = readFileSync('/opt/dsh/runtime', 'utf8')
const stock = buildingStock ? undefined : read('/opt/dsh/stock/manifest')
if (!buildingStock && stock?.runtime !== runtime) throw Error('Missing compatible stock manifest')

// Compose static names only: no plugin import, web listener, credentials, schedule store or user expression evaluation.
const shadow = mkdtempSync(`${process.env.CLOUD_DSH_RUNTIME}/shadow-`)
try {
  const dir = join(shadow, 'profiles/web')
  mkdirSync(dir, { recursive: true })
  for (const file of ['package.json', 'cordis.patch.yml', PROFILE_COMPATIBILITY_FILENAME]) {
    if (existsSync(join(profile, file))) copyFileSync(join(profile, file), join(dir, file))
  }
  if (existsSync(`${profile}/node_modules`)) symlinkSync(`${profile}/node_modules`, `${dir}/node_modules`, 'dir')
  if (existsSync(`${home}/cordis.patch.yml`)) copyFileSync(`${home}/cordis.patch.yml`, `${shadow}/cordis.patch.yml`)
  const loaded = loadProfile('dsh', 'web', anchor, shadow)
  if (loaded.skippedBundles.length) throw Error('Selected bundle unavailable')
  const patches = restorePaths(readProfilePatches('dsh', {
    name: 'web', dir, home: shadow, installAnchor: anchor, cwd: '/home/node',
    patchPath: loaded.patchPath, overlayPaths: [overlay], startedBundles: [], telemetryDisabledEnv: process.env.DSH_TELEMETRY_DISABLED,
  }, loaded), shadow, home)
  const rows = composeEntries([patches])
  const resources = new Set<string>(stock?.resources)
  const entries = new Set<string>(stock?.entries)
  const names: Record<string, string> = {}
  const bundles: Record<string, string[]> = {}
  const required = new Set<string>()
  const available: Code = {}
  const code: Code = {}
  const active = plugins(rows)
  const layers = [...loaded.layers]
  if (buildingStock) {
    // Resolve each optional layer without applying its overrides to the web defaults.
    const extra = join(shadow, 'optional')
    mkdirSync(extra)
    const supported = OPTIONAL_BUNDLES.filter(name => name !== inspector)
    publish(join(extra, 'package.json'), { dsh: { profile: { bundles: supported } } })
    const optional = loadProfileDirectory('dsh', extra, anchor)
    if (optional.skippedBundles.length) throw Error(`Unavailable optional bundles: ${JSON.stringify(optional.skippedBundles)}`)
    layers.push(...optional.layers)
    for (const layer of layers) {
      active.push(...plugins(layer.patches.flatMap((patch: any) => patch.insert ?? []), true))
    }
  }
  const owners = new Map<string, string>()
  const contributors = new Map<string, Set<string>>()
  for (const layer of layers) {
    if (layer.packageDir !== '/opt/dsh/workspace-image') {
      resources.add(realpathSync(join(layer.packageDir, 'package.json')))
      for (const path of layer.patchPaths) resources.add(realpathSync(path))
    }
    const manifest = read(join(layer.packageDir, 'package.json'))
    const dependencies = { ...manifest.optionalDependencies, ...manifest.dependencies }
    const inserted = layer.patches.flatMap((patch: any) => patch.insert ?? [])
    for (const item of plugins(restorePaths(inserted, shadow, home), true)) {
      if (!item.name) continue
      const pkg = bare(item.name)
      if (Object.hasOwn(dependencies, pkg) && !owners.has(pkg)) owners.set(pkg, layer.packageDir)
      if (layer.packageDir !== '/opt/dsh/workspace-image') {
        const sources = contributors.get(item.name) ?? new Set<string>()
        sources.add(layer.packageName)
        contributors.set(item.name, sources)
      }
    }
  }
  for (const row of active) {
    if (!row.name || row.name.startsWith('cordis:')) continue
    const spec = row.name.startsWith('file:') ? fileURLToPath(row.name) : row.name
    const owner = owners.get(bare(spec))
    let path: string
    try { path = Bun.resolveSync(spec, owner ?? dir) }
    catch { path = Bun.resolveSync(spec, dirname(anchor)) }
    path = realpathSync(path)
    if (!buildingStock && (!entries.has(path) || required.has(path))) {
      const sources = contributors.get(row.name)
      if (sources) bundles[path] = [...new Set([...(bundles[path] ?? []), ...sources])]
    }
    if (entries.has(path)) continue
    entries.add(path)
    if (!buildingStock) {
      names[path] = spec.startsWith('/') ? row.id : spec
      required.add(path)
    }
    resources.add(path)
    let pkg = dirname(path)
    while (pkg !== '/' && !existsSync(join(pkg, 'package.json'))) pkg = dirname(pkg)
    if (pkg === '/') continue
    const manifest = read(join(pkg, 'package.json'))
    resources.add(join(pkg, 'package.json'))
    if (buildingStock) {
      for (const path of pluginExports(pkg, manifest.exports)) {
        entries.add(path)
        resources.add(path)
      }
    }
    if (manifest.dsh?.client) {
      const client = manifest.exports?.['./client']
      const file = typeof client === 'string' ? client : client?.default
      if (file) resources.add(join(pkg, file))
    }
  }
  if (!entries.size || [...resources].some(path => !existsSync(path))) throw Error('Missing core resources')
  process.chdir('/')
  for (const path of required) code[path] = available[path] = await fingerprint(path)
  if (!buildingStock) {
    // Retain previously compiled, still-installed plugins. Never resurrect removed packages.
    const removed = new Set(read(`${profile}/.cloud-removals.json`) ?? [])
    const installed = read(`${profile}/package.json`)?.dependencies ?? {}
    const disabled = new Set(plugins(rows, true).filter(row => row.name?.startsWith('file:')).map(row => fileURLToPath(row.name)))
    for (const dir of cachedBuilds('/core-cache')) {
      let previous
      try { previous = read(`${dir}/manifest`) } catch { continue }
      if (previous?.runtime !== runtime || !previous.code) continue
      for (const path of Object.keys(previous.code)) {
        if (Object.hasOwn(code, path) || !existsSync(path)) continue
        const sources: string[] = previous.bundles?.[path] ?? []
        const kept = sources.filter(name => !removed.has(name) && Object.hasOwn(installed, name))
        const standalone = !sources.length && path.startsWith(`${profile}/node_modules/`)
        if (!disabled.has(path) && !kept.length && !standalone) continue
        try { available[path] ??= await fingerprint(path) } catch { continue }
        if (available[path] !== previous.code[path]) continue
        code[path] = available[path]
        bundles[path] = kept
        names[path] = previous.names?.[path] ?? 'Plugin'
        entries.add(path)
        resources.add(path)
      }
    }
  }
  const composition = buildKey(runtime, code)
  publish(process.argv[2], { composition, resources: [...resources], entries: [...entries], required: [...required], available, code, names, bundles })
} finally { rmSync(shadow, { recursive: true, force: true }) }

function bare(name: string) {
  return name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/')
}

// A non-AOT scan records what the resolver actually selected, including local imports.
// Paths below /opt/dsh are immutable and already covered by the runtime digest.
async function fingerprint(path: string) {
  const result = await Bun.build({ root: '/', target: 'bun', entrypoints: [path], plugins: [bunCompatPlugin], metafile: true })
  if (!result.success) throw new AggregateError(result.logs)
  const inputs = result.metafile!.inputs
  const manifests = new Set<string>()
  const files = Object.keys(inputs).sort().map(name => {
    const file = join('/', name)
    if (file.startsWith('/opt/dsh/') || !existsSync(file)) return name
    let dir = dirname(file)
    while (dir !== '/' && dir !== profile && dir !== home) {
      const manifest = join(dir, 'package.json')
      if (existsSync(manifest)) { manifests.add(manifest); break }
      dir = dirname(dir)
    }
    return [name, new Bun.CryptoHasher('sha256').update(readFileSync(file)).digest('hex'), inputs[name].imports]
  })
  return digest([files, [...manifests].sort().map(file => [file, read(file)])])
}
