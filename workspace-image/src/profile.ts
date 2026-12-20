import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { composition } from './core'

export function publish(path: string, value: unknown) {
  const temp = path + '.' + crypto.randomUUID()
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
  renameSync(temp, path)
}

export function read(path: string) {
  try { return JSON.parse(readFileSync(path, 'utf8')) }
  catch (error: any) { if (error.code !== 'ENOENT') throw error }
}

export function defaults(root: string, parse: (path: string) => unknown[]) {
  return ['global', 'user'].flatMap(name => {
    const path = join(root, name + '.cordis.yml')
    if (!existsSync(path)) return []
    return [{ packageName: 'cloud-dsh-' + name, packageDir: '/opt/dsh/workspace-image', patchPaths: [path], patches: parse(path) }]
  })
}

// rc.4 turns relative plugin names into file URLs while parsing insertions.
export function restorePaths<T>(patches: T, shadow: string, home: string): T {
  return JSON.parse(JSON.stringify(patches).replaceAll(`file://${shadow}/`, `file://${home}/`))
}

type Rows = Parameters<typeof composition>[0]

export function reconcileAllowed(before: Rows, after: Rows) {
  return composition(before, '') === composition(after, '')
}

export function bootPatches<T>(snapshot: string | undefined, load: () => T, compose: (layers: T[]) => Rows): T {
  const fresh = load()
  if (!snapshot) return fresh
  const saved = read(snapshot) as T
  return reconcileAllowed(compose([saved]), compose([fresh])) ? fresh : saved
}

export function deferRemoval(dir: string, name: string, cancel = false) {
  const file = join(dir, '.cloud-removals.json')
  const names = new Set<string>(read(file) ?? [])
  if (cancel) names.delete(name)
  else names.add(name)
  publish(file, [...names])
}

export async function finishRemovals(dir: string, remove: (name: string) => Promise<void>) {
  for (const name of read(join(dir, '.cloud-removals.json')) ?? []) {
    const manifest = read(join(dir, 'package.json'))
    if (Object.hasOwn(manifest.dependencies ?? {}, name) && !manifest.dsh.profile.bundles.includes(name)) {
      if (!/^(?:@[\w.-]+\/)?[\w][\w.-]*$/.test(name)) throw Error('Invalid package removal')
      await remove(name)
    }
    deferRemoval(dir, name, true)
  }
}
