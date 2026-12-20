import { expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootPatches, defaults, deferRemoval, finishRemovals, reconcileAllowed, restorePaths } from '../src/profile'
import { transform } from '../src/hooks'
import { plugins } from '../src/core'

test('Models settings shows live managed routes without a profile or editor and follows catalog changes', () => {
  const name = '@deepseek-ai/dsh-client-ui-settings-models'
  // The published client joins adapter-only routes with an empty settings namespace.
  const source = `const configured=state.rows.filter(row=>row.configured);
    return configured.map(row=>{const target=targetOf(row);return target})`
  const patched = transform(name, '0.3.0-rc.4', source)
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
  expect(() => transform(name, '0.3.0-rc.4', source + source)).toThrow(/anchor/)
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
    expect(() => transform('@deepseek-ai/dsh-app-boot', '0.3.0-rc.5', '')).toThrow(/version/)
    expect(() => transform('@deepseek-ai/dsh-app-boot', '0.3.0-rc.4', 'changed upstream')).toThrow(/anchor/)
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

test('warm startup takes fresh settings but defers a changed plugin set to its own core', () => {
  const root = mkdtempSync(join(tmpdir(), 'warm-'))
  try {
    const file = join(root, 'patches')
    const original = [{ id: 'adapter', name: 'model', config: { model: 'old' } }]
    writeFileSync(file, JSON.stringify(original))
    const fresh = [{ ...original[0], config: { model: 'new' } }]
    const compose = (layers: typeof original[]) => layers.flat()
    expect(bootPatches(file, () => fresh, compose)).toEqual(fresh)
    expect(bootPatches(file, () => [], compose)).toEqual(original)
    expect(bootPatches(undefined, () => [], compose)).toEqual([])
  } finally { rmSync(root, { recursive: true }) }
})
