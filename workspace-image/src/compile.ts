import { chmodSync, mkdirSync, readFileSync } from 'node:fs'
import { bunCompatPlugin } from '/usr/local/lib/bun-compat/plugin.mjs'
import { publish, read } from './profile'

const [graph, out] = process.argv.slice(2)
const { entries, resources, composition, code, names, bundles } = read(graph)
mkdirSync(out, { recursive: true })
process.chdir('/')
const result = await Bun.build({
  root: '/', // The disk resolver strips /$bunfs/root/ to recover the original absolute path.
  entrypoints: ['/usr/local/lib/bun-compat/entry.mjs', ...entries.sort()],
  plugins: [bunCompatPlugin],
  compile: { outfile: `${out}/core`, aot: true, aotAllowCodeFromDisk: true },
})
if (!result.success) throw new AggregateError(result.logs)
chmodSync(`${out}/core`, 0o755)
publish(`${out}/manifest`, { runtime: readFileSync('/opt/dsh/runtime', 'utf8'), composition, resources, entries, code, names, bundles })
