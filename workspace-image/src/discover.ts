import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { composeEntries, loadProfile, readProfilePatches, PROFILE_COMPATIBILITY_FILENAME } from '@deepseek-ai/dsh-app-boot'
import { composition, digest, plugins } from './core'
import { publish, read, restorePaths } from './profile'

const home = '/dsh-home'
const profile = `${home}/profiles/web`
const anchor = '/opt/dsh/node_modules/@deepseek-ai/dsh/package.json'
const overlay = '/usr/local/lib/bun.patch.yml'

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
  const resources = new Set<string>()
  const entries = new Set<string>()
  const versions = new Map<string, string>()
  const owners = new Map<string, string>()
  for (const layer of loaded.layers) {
    if (layer.packageDir !== '/opt/dsh/workspace-image') {
      resources.add(realpathSync(join(layer.packageDir, 'package.json')))
      for (const path of layer.patchPaths) resources.add(realpathSync(path))
    }
    const manifest = read(join(layer.packageDir, 'package.json'))
    const dependencies = { ...manifest.optionalDependencies, ...manifest.dependencies }
    for (const item of plugins(layer.patches.flatMap((patch: any) => patch.insert ?? []))) {
      if (!item.name) continue
      const pkg = bare(item.name)
      if (Object.hasOwn(dependencies, pkg) && !owners.has(pkg)) owners.set(pkg, layer.packageDir)
    }
  }
  for (const row of plugins(rows)) {
    if (row.name.startsWith('cordis:')) continue
    const spec = row.name.startsWith('file:') ? fileURLToPath(row.name) : row.name
    const owner = owners.get(bare(spec))
    let path: string
    try { path = Bun.resolveSync(spec, owner ?? dir) }
    catch { path = Bun.resolveSync(spec, dirname(anchor)) }
    path = realpathSync(path)
    entries.add(path)
    resources.add(path)
    let pkg = dirname(path)
    while (pkg !== '/' && !existsSync(join(pkg, 'package.json'))) pkg = dirname(pkg)
    if (pkg === '/') continue
    const manifest = read(join(pkg, 'package.json'))
    versions.set(pkg, manifest.version)
    resources.add(join(pkg, 'package.json'))
    if (manifest.dsh?.client) {
      const client = manifest.exports?.['./client']
      const file = typeof client === 'string' ? client : client?.default
      if (file) resources.add(join(pkg, file))
    }
  }
  if (!entries.size || [...resources].some(path => !existsSync(path))) throw Error('Missing core resources')
  const key = composition(rows, digest([[...versions], [...entries]]))
  publish(process.argv[2], { composition: key, resources: [...resources], entries: [...entries], patches })
} finally { rmSync(shadow, { recursive: true, force: true }) }

function bare(name: string) {
  return name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/')
}
