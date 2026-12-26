import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { digest } from './core'
import { root, transform, version } from './hooks'

// Executed only while constructing the image. Local and user-installed packages are never rewritten.
const files: string[] = []
for (const id of ['dsh', 'dsh-app-boot', 'dsh-config-editor', 'dsh-hmr', 'dsh-plugin-manager', 'dsh-api-gateway', 'dsh-schedule', 'dsh-experimental-speech-to-text-sensevoice', 'dsh-llm-pi-ai', 'dsh-client-ui-settings-models', 'pi-ai']) {
  const name = (id === 'pi-ai' ? '@earendil-works/' : '@deepseek-ai/') + id
  const pkg = '/opt/dsh/node_modules/' + name
  if (id === 'dsh-experimental-speech-to-text-sensevoice') files.push(`${pkg}/lib/worker.js`)
  const manifest = JSON.parse(readFileSync(`${pkg}/package.json`, 'utf8'))
  const file = pkg + (id === 'pi-ai' ? '/dist/api/openai-completions.js'
    : id === 'dsh' ? '/lib/profile-boot-Dpu3FVYA.js'
    : id === 'dsh-client-ui-settings-models' ? '/lib/client.js' : '/lib/index.js')
  const patched = transform(name, manifest.version, readFileSync(file, 'utf8'))
  new Bun.Transpiler({ loader: 'js' }).transformSync(patched)
  writeFileSync(file, patched)
  files.push(file)
}
for (const dir of [root, '/usr/local/lib/bun-compat']) {
  for (const name of readdirSync(dir).sort()) files.push(join(dir, name))
}
files.push('/opt/dsh/package-lock.json', '/usr/local/lib/bun.patch.yml')
const runtime = digest([version, Bun.version, Bun.revision, process.arch, files.map(file => digest(readFileSync(file, 'utf8')))])
writeFileSync('/opt/dsh/runtime', runtime)
const launcher = await Bun.build({ entrypoints: [`${root}/launcher.ts`], compile: { outfile: '/usr/local/bin/dsh-start', aot: true } })
if (!launcher.success) throw new AggregateError(launcher.logs)
