import { expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaults, deferRemoval, finishRemovals, reconcileAllowed, restorePaths } from '../src/profile'
import { transform } from '../src/hooks'
import { plugins } from '../src/core'
import { notice } from '../src/notice'

test('SenseVoice preparation starts standalone Bun with the installed worker, not the compiled CLI', () => {
  const name = '@deepseek-ai/dsh-experimental-speech-to-text-sensevoice'
  const source = `const paths = {
    worker: fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./worker.ts" : "./worker.js", import.meta.url))
  };
  return [process.execPath, paths.worker, JSON.stringify(paths)]`
  const patched = transform(name, '0.4.0-alpha.1', source)
  const worker = `/opt/dsh/node_modules/${name}/lib/worker.js`
  expect(new Function(patched)()).toEqual(['/usr/local/bin/bun', worker, JSON.stringify({ worker })])
  expect(() => transform(name, '0.4.0-alpha.1', source.replace('./worker.js', './other.js'))).toThrow(/anchor/)
})

test('Bun HMR requires active entries and preserves native restart reasons', () => {
  const source = `const restartReason = compared === void 0 || unavailable ? "module-comparison" : result.restartReason;
    return restartReason;`
  const reconcile = new Function('compared', 'unavailable', 'result', 'requiredIds', transform('@deepseek-ai/dsh-hmr', '0.4.0-alpha.1', source))
  const row = { options: { id: 'tool' }, fiber: { state: 2 } }
  const host = { ctx: { loader: { entries: () => [row] } } }
  expect(reconcile.call(host, {}, true, {}, ['tool'])).toBeUndefined()
  expect(reconcile.call(host, {}, true, { restartReason: 'package-moved' }, ['tool'])).toBe('package-moved')
  expect(reconcile.call(host, undefined, true, {}, ['tool'])).toBe('module-comparison')
  expect(reconcile.call(host, {}, true, {}, ['missing'])).toBe('module-comparison')
  row.fiber.state = 1
  expect(reconcile.call(host, {}, true, {}, ['tool'])).toBe('module-comparison')
})

test('optimization stays silent until staged, Later dismisses one operation and Restart sends its approval', async () => {
  const later = { onclick() {} }
  const restart = { async onclick() {} }
  const title = { textContent: '' }
  const card = {
    isConnected: false,
    setAttribute() {},
    querySelectorAll: () => [later, restart],
    querySelector: (tag: string) => tag === 'strong' ? title : {},
    remove() { this.isConnected = false },
  }
  const document = {
    createElement: (tag: string) => tag === 'aside' ? card : {},
    head: { append() {} }, body: { append() { card.isConnected = true } },
  }
  const update = { status: 'compiling', deferred: true, key: 'first', names: ['<tool>'] }
  const approvals: string[] = []
  const fetch = async (path: string, init: RequestInit) => {
    if (path === '/_cloud-dsh/restart') approvals.push(new Headers(init.headers).get('x-dsh-update')!)
    return Response.json(path === '/_cloud-dsh/status' ? { status: update.status, generation: 'g' } : update)
  }
  let tick!: () => Promise<void>
  await new Promise<void>(resolve => {
    new Function('document', 'fetch', 'setTimeout', notice)(document, fetch, (next: typeof tick) => { tick = next; resolve() })
  })
  expect(card.isConnected).toBe(false)
  update.status = 'staged'
  await tick()
  expect(card.isConnected).toBe(true)
  expect(title.textContent).toContain('<tool>')
  later.onclick()
  await tick()
  expect(card.isConnected).toBe(false)
  expect(approvals).toEqual([])
  update.key = 'second'
  await tick()
  expect(card.isConnected).toBe(true)
  await restart.onclick()
  expect(approvals).toEqual(['second'])
})

test('Models settings shows live managed routes without a profile or editor and follows catalog changes', () => {
  const name = '@deepseek-ai/dsh-client-ui-settings-models'
  // The published client joins adapter-only routes with an empty settings namespace.
  const source = `const configured=state.rows.filter(row=>row.configured);
    return configured.map(row=>{const target=targetOf(row);return target})`
  const patched = transform(name, '0.4.0-alpha.1', source)
  const render = new Function('state', 'targetOf', 'react', 'ModelsSection_module_css_default', patched)
  const react = { createElement: (tag: string, props: object, ...children: unknown[]) => ({ tag, ...props, children }) }
  const personal = { configured: true, entry: { provider: 'personal', settingsNs: 'llm-pi-ai' } }
  const managed = { configured: false, entry: { provider: 'cloud-dsh-team', displayName: 'Team', active: true, settingsNs: '' } }
  const other = { ...managed, entry: { ...managed.entry, provider: 'other' } }
  const state = { rows: [personal, managed, other] }
  const cards = () => render(state, (row: typeof personal) => `edit:${row.entry.provider}`, react, {})
  const [editor, card] = cards()
  expect(editor).toBe('edit:personal')
  expect(card).toMatchObject({ tag: 'li', key: 'cloud-dsh-team' })
  expect(JSON.stringify(card)).toContain('Team')
  expect(JSON.stringify(card)).toContain('Managed')
  expect(JSON.stringify(card)).not.toMatch(/button|input|edit:/)
  managed.entry.displayName = 'Updated'
  expect(JSON.stringify(cards())).toContain('Updated')
  managed.entry.active = false
  expect(cards()).toEqual(['edit:personal'])
  state.rows = [personal]
  expect(cards()).toEqual(['edit:personal'])
  expect(() => transform(name, '0.4.0-alpha.1', source + source)).toThrow(/anchor/)
})

test('Linux discovery skips unavailable platform rows and includes custom group modules without executing expressions', () => {
  const group = { name: 'custom', id: 'group', group: true, config: [
    { name: 'windows', id: 'optional', disabled: { __jsExpr: "process.platform !== 'win32'" } },
    { name: 'dynamic', id: 'runtime', disabled: { __jsExpr: 'ctx.get("service")' } },
  ] }
  expect(plugins([group]).map(row => row.name)).toEqual(['custom', 'dynamic'])
})

test('native patch lists follow bundles and precede user settings without changing the profile', () => {
  const root = mkdtempSync(join(tmpdir(), 'patches-'))
  try {
    for (const name of ['global', 'user']) writeFileSync(join(root, name + '.cordis.yml'), name)
    const layers = defaults(root, path => [readFileSync(path, 'utf8')])
    expect(['bundle', ...layers.flatMap(layer => layer.patches), 'profile', 'home']).toEqual(['bundle', 'global', 'user', 'profile', 'home'])
    expect(() => transform('@deepseek-ai/dsh-app-boot', '0.3.0-rc.4', '')).toThrow(/version/)
    expect(() => transform('@deepseek-ai/dsh-app-boot', '0.4.0-alpha.1', 'changed upstream')).toThrow(/anchor/)
  } finally { rmSync(root, { recursive: true }) }
})

test('uninstall keeps files until stop and skips a re-enabled bundle', async () => {
  const root = mkdtempSync(join(tmpdir(), 'removal-'))
  try {
    const profile = join(root, 'profiles/web')
    mkdirSync(profile, { recursive: true })
    const manifest = { dependencies: { one: '1', two: '1' }, dsh: { profile: { bundles: ['two'] } } }
    writeFileSync(join(profile, 'package.json'), JSON.stringify(manifest))
    const removed: string[] = []
    deferRemoval(profile, 'one')
    deferRemoval(profile, 'two')
    expect(removed).toEqual([])
    await finishRemovals(profile, async name => { removed.push(name) })
    expect(removed).toEqual(['one'])
    await finishRemovals(profile, async name => { removed.push(name) })
    expect(removed).toEqual(['one'])
  } finally { rmSync(root, { recursive: true }) }
})

test('native config edits cannot activate pending plugin changes, including lazy preset plugins', () => {
  const initial = [{ name: '@deepseek-ai/dsh-agent-preset', id: 'preset', config: { plugins: [{ id: 'tool', name: 'tool' }] } }]
  expect(plugins(initial).map(row => row.name)).toEqual(['@deepseek-ai/dsh-agent-preset', 'tool'])
  expect(reconcileAllowed(initial, [{ ...initial[0], config: { ...initial[0].config, order: 5 } }])).toBe(true)
  expect(reconcileAllowed(initial, [{ ...initial[0], config: { plugins: [] } }])).toBe(false)
})

test('relative file plugins keep their real home identity across isolated scans', () => {
  const graph = (shadow: string) => restorePaths([{ insert: [{
    id: 'local', name: `file://${shadow}/profiles/web/local.ts`,
  }] }], shadow, '/dsh-home')
  expect(graph('/tmp/one')).toEqual(graph('/tmp/two'))
  expect(graph('/tmp/one')[0].insert[0].name).toBe('file:///dsh-home/profiles/web/local.ts')
})

test('stock compilation includes disabled plugin choices but still respects platform guards', () => {
  const group = { id: 'optional', name: 'cordis:group', disabled: true, config: [
    { id: 'child', name: 'child', disabled: true },
    { id: 'win', name: 'win', disabled: { __jsExpr: "process.platform !== 'win32'" } },
  ] }
  expect(plugins([group])).toEqual([])
  expect(plugins([group], true).map(row => row.id)).toEqual(['optional', 'child'])
})
