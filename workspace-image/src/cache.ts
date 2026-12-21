import { readdirSync, rmSync, statSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { digest } from './core'

export type Code = Record<string, string>

export function buildKey(runtime: string, code: Code) {
  return digest([runtime, Object.keys(code).sort().map(path => [path, code[path]])])
}

export function covers(candidate: Code, required: string[], available: Code) {
  return required.every(path => Object.hasOwn(candidate, path)) &&
    Object.keys(candidate).every(path => candidate[path] === available[path])
}

export function cachedBuilds(dir: string) {
  return readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^[a-f0-9]{64}$/.test(entry.name))
    .map(entry => join(dir, entry.name))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
}

export function touch(path: string) {
  const now = new Date()
  utimesSync(path, now, now)
}

export function prune(dir: string, keep: string[]) {
  const builds = cachedBuilds(dir)
  let count = builds.length
  for (const path of builds.reverse()) {
    if (count <= 3) break
    if (keep.includes(path)) continue
    rmSync(path, { recursive: true, force: true })
    count--
  }
}
