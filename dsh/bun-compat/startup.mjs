import { compileAot } from './aot.mjs';
import { dshHomePath, pruneCache } from './cache.mjs';

const [outfile, ...runtimeArgs] = process.argv.slice(2);
if (!outfile) {
  console.error('usage: startup.mjs <outfile> [dsh args...]');
  process.exit(2);
}

try {
  const count = await compileAot({ sourceHome: dshHomePath(), runtimeArgs, outfile });
  pruneCache(outfile);
  console.error(`dsh-aot: compiled ${count} plugin entry points for installed profile`);
} catch (error) {
  console.error(`dsh-aot: startup compile failed: ${error?.message ?? error}`);
  process.exitCode = 1;
}
