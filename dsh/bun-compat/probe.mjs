import { appendFileSync } from 'node:fs';
import { plugin } from 'bun';
import { bunCompatPlugin } from './plugin.mjs';
import { patchUndici } from './undici.mjs';

const logPath = process.env.DSH_BUN_IMPORT_LOG;
plugin(bunCompatPlugin);
plugin({
  name: 'dsh-bun-import-log',
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (args.importer
        && args.kind === 'dynamic-import'
        && args.path.startsWith('/')
        && /\.(?:[cm]?[jt]sx?)$/.test(args.path)) {
        appendFileSync(logPath, `${args.path}\n`);
      }
      return undefined;
    });
  },
});
patchUndici();
