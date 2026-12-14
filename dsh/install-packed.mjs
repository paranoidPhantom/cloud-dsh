import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

function matches(values, current) {
  if (!values) return true;
  if (values.includes(`!${current}`)) return false;
  return values.includes(current) || values.includes('any') || values.every(value => value.startsWith('!'));
}

const packages = new Map();
for (const tarball of process.argv.slice(2)) {
  const manifest = JSON.parse(execFileSync('tar', ['-xOf', tarball, 'package/package.json'], { encoding: 'utf8' }));
  if (matches(manifest.os, process.platform) && matches(manifest.cpu, process.arch)) {
    packages.set(manifest.name, { tarball, manifest });
  }
}

// Follow the CLI's runtime dependencies through the local packages. Unrelated
// packages from the release families are not needed in the workspace image.
const cli = '@deepseek-ai/dsh';
if (!packages.has(cli)) throw new Error('Missing locally built DSH package');

const dependencies = {};
function include(name) {
  const pkg = packages.get(name);
  if (!pkg || Object.hasOwn(dependencies, name)) return;

  dependencies[name] = `file:${pkg.tarball}`;
  for (const section of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const dependency of Object.keys(pkg.manifest[section] ?? {})) include(dependency);
  }
}

include(cli);
writeFileSync('package.json', `${JSON.stringify({ private: true, dependencies }, null, 2)}\n`);
