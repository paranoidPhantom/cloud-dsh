import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export async function firstHome(home: string, plugins: string[], install: (spec: string) => Promise<void>) {
  if (readdirSync(home).length) return
  writeFileSync(join(home, '.cloud-initialized'), '', { flag: 'wx' })
  for (const spec of plugins) {
    try { await install(spec) } catch { console.warn('Starter plugin installation failed') }
  }
}

export function digest(input: unknown) {
  return new Bun.CryptoHasher('sha256').update(JSON.stringify(input)).digest('hex')
}

type Row = { id: string; name: string; disabled?: unknown; group?: boolean; config?: unknown }

export function plugins(rows: Row[], includeDisabled = false): Row[] {
  return rows.flatMap(row => {
    // Recognize rc.4's platform guards without evaluating arbitrary Cordis expressions.
    const condition = (row.disabled as { __jsExpr?: string })?.__jsExpr
    if ((!includeDisabled && row.disabled === true) || (condition === "process.platform !== 'win32'" && process.platform !== 'win32') ||
        (condition === "process.platform !== 'darwin'" && process.platform !== 'darwin') ||
        (condition === "process.platform !== 'darwin' && process.platform !== 'win32'" && process.platform === 'linux')) return []
    if ((row.group || row.name === 'cordis:group') && Array.isArray(row.config)) return [row, ...plugins(row.config, includeDisabled)]
    const nested = (row.config as { plugins?: Row[] })?.plugins
    if (row.name === '@deepseek-ai/dsh-agent-preset' && Array.isArray(nested)) return [row, ...plugins(nested, includeDisabled)]
    return [row]
  })
}

// DSH can insert rows at runtime that no bundle names, such as @deepseek-ai/dsh-mcp-manager/server.
// Find a package's exported plugin modules without importing them.
export function pluginExports(dir: string, exports: unknown): string[] {
  if (!exports || typeof exports !== 'object') return []
  return Object.entries(exports).flatMap(([key, value]) => {
    const file = typeof value === 'string' ? value : value?.default
    if (key === './client' || key.includes('*') || typeof file !== 'string' || !/\.m?js$/.test(file)) return []
    const path = join(dir, file)
    if (!existsSync(path)) return []
    const found = new Bun.Transpiler({ loader: 'js' }).scan(readFileSync(path, 'utf8')).exports
    return found.includes('apply') ? [realpathSync(path)] : []
  })
}

export function composition(rows: Row[], packages: string) {
  return digest([packages, plugins(rows).map(({ id, name, disabled }) => [id, name, disabled ?? false])])
}

export type Cache = { runtime: string; composition: string; resources: string[] }
export function compatible(cache: Cache, runtime: string) {
  return cache?.runtime === runtime && !!cache.composition && Array.isArray(cache.resources) &&
    cache.resources.length > 0 && cache.resources.every(path => typeof path === 'string' && existsSync(path))
}

export function removeAbandonedBuilds(cache: string, keep?: string) {
  for (const entry of readdirSync(cache, { withFileTypes: true })) {
    const path = join(cache, entry.name)
    if (entry.isDirectory() && /^build-[\w-]+$/.test(entry.name) && path !== keep) {
      rmSync(path, { recursive: true, force: true })
    }
  }
}

type Build = { key: string; signal: AbortSignal }

export class Replacements {
  status: 'ready' | 'compiling' | 'staged' | 'failed' | 'restarting' = 'ready'
  staged?: string
  approval?: string
  private pending?: Build
  private controller?: AbortController

  constructor(public active: string) {}

  request(key: string) {
    if (key === this.pending?.key) return
    this.controller?.abort()
    this.pending = undefined
    this.staged = undefined
    this.approval = undefined
    if (key === this.active) {
      this.status = 'ready'
      return
    }
    this.controller = new AbortController()
    this.status = 'compiling'
    return this.pending = { key, signal: this.controller.signal }
  }

  stage(build: Build, path: string) {
    if (build !== this.pending || build.signal.aborted) return false
    this.staged = path
    this.approval = crypto.randomUUID()
    this.status = 'staged'
    return true
  }

  fail(build: Build) {
    if (build !== this.pending) return
    this.staged = undefined
    this.approval = undefined
    this.status = 'failed'
  }

  approved(key: unknown) {
    return !!this.approval && this.approval === key && !!this.staged
  }
}
