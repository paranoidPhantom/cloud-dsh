import { compileAot } from './aot.mjs';

try {
  const count = await compileAot({ outfile: '/usr/local/bin/dsh-aot' });
  console.log(`dsh-aot: compiled ${count} plugin entry points`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
