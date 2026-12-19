# Bun migration notes

Goal: lower startup time and idle RAM for DSH under Bun while keeping stock DSH behaviour.

## Main gains

1. **Compile all startup plugins into one AOT executable.** Bun's compiler only covers modules
   reachable at build time. Probe a real DSH boot to find every dynamically imported plugin,
   add those paths as extra entry points, and build with AOT. This removes interpreter/JIT/module
   overhead for the whole plugin graph.
2. **Replace the Node launcher with a Bun AOT binary.** The Node wrapper costs ~15 MiB of private
   memory. A compiled Bun launcher cuts wrapper RSS roughly in half and private memory by ~4x.
3. **Do not retain client bundles in the server.** DSH's client-modules service keeps every browser
   plugin bundle and generated response body in memory. Serve from disk on demand and keep only
   small metadata in RAM.
4. **Release startup garbage.** Run `Bun.gc(true)` once after boot; set
   `MIMALLOC_PURGE_DELAY=0`. Small gain, but free.
5. **Compile installed profile plugins at container startup.** Keep Bun in the image. On start,
   rebuild the AOT executable with the active profile plugins and cache it by profile fingerprint
   in the container. Warm wakes reuse the cache; first start or plugin changes pay one compile.

## Implementation shape

1. **Runtime split:** keep Node for package/plugin installation; run `dsh web` under Bun.
2. **Compatibility layer:** use Bun's build/plugin hooks (`Bun.plugin`) to rewrite Node-specific
   DSH internals in memory at build time and to patch runtime-loaded disk modules. Do not edit
   `node_modules` on disk.
3. **Plugin discovery:** boot DSH under Bun with a small collector plugin that records every
   dynamic absolute import, stop when ready, then compile the core entry plus all discovered plugin
   paths with Bun AOT and `allowCodeFromDisk` fallback. For startup builds, boot against a temporary
   shadow home that copies profile config and symlinks the real profile `node_modules`.
4. **Launcher:** compile the existing wrapper (launch token capture/redaction, health, launch page,
   proxy, child lifecycle) with Bun AOT and make it the container entrypoint. On Bun runtime it
   checks the profile fingerprint, runs the startup compiler on a cache miss, and falls back to
   Node if compiling installed plugins fails.
5. **Memory cleanup after boot:** schedule GC, set allocator purge, and remove large caches from
   `dsh-client-modules`.

## Pitfalls we hit

- **AOT is closed-world.** Dynamic imports not compiled in are interpreted from disk; they cost
  RAM and need `allowCodeFromDisk`. There is no way to hot-load a new AOT module into a running
  process — recompiling the plugin requires a new executable and restart.
- **Compiled paths are virtual (`/$bunfs/...`).** Any code resolving `import.meta.url`,
  package.json, native addons, or loader paths must normalize virtual paths back to real disk
  paths. `import.meta.resolve()` in an AOT binary cannot reliably resolve unembedded disk
  packages; use a disk resolver fallback (`Bun.resolveSync`) when needed.
- **Runtime `onLoad` hooks must exclude virtual paths.** If a hook filter matches a compiled
  module and reads `/$bunfs/...` from disk it fails; returning `undefined` from a matched hook can
  also break the compiled import. Exclude `$bunfs` in the filter itself.
- **Mixing disk code and compiled code is forbidden in one direction.** Disk-loaded plugins cannot
  import modules compiled into the executable (including their package.json/assets). Do not solve
  this by externalizing core packages: interpreted core adds ~30 MiB. Either compile those plugins
  too, keep the profile stock-only, or register embedded modules as object modules through Bun's
  runtime plugin API so disk plugins share the compiled instances. Remove shadowed copies from
  profile `node_modules` to avoid duplicates.
- **Don't trust the health check alone.** Check stderr as well as stdout; optional plugins can fail
  to import while the launcher still reports ready. Always load the real UI assets and exercise
  terminal/agent flows after building.
- **UI loading changes RAM.** Fetching the client plugin bundles can add 10–20 MiB; verify memory
  after UI load, not only at idle.
- **Native modules/PTY:** lazy `require` anchored at `import.meta.url` cannot find native packages
  from `$bunfs`, and `Bun.Terminal` children need `detached: true` for controlling TTY/job
  control. Emulate `onData`/`onExit`/`pause`/`resume` carefully; verify an interactive bash prompt.
- **Built-in objects are read-only in AOT.** Polyfills that assign to built-ins (e.g.
  `Intl.DurationFormat.prototype`) fail unless the compiled program itself also assigns to that
  member. Vendored bundle resolution can also differ from runtime resolution (fix specific package
  exports with a build-time alias if needed).
- **Cache accounting is misleading.** The first process to fault a large executable is charged its
  file pages as active cache; a warm container or `anonymous` memory shows the true working set.
  Measure the same sleep/cache state on both runtimes, and don't compare Windows Working Set
  trimming with Linux cgroup memory.
- **Profile plugins need two-anchor resolution.** Plugins in the profile `node_modules` import DSH
  peer packages that live only in `/opt/dsh/node_modules`. Resolve local profile packages first,
  then fall back to the installation tree. Do not call `Bun.resolveSync` recursively from an
  `onResolve` hook without a reentrancy guard; Bun may auto-install a newer package from npm.
- **Do not trust the probe's ready line alone.** Treat `failed to import:` on probe stderr as a
  compile failure and fall back rather than shipping a binary with missing plugins.
- **Installed plugins change only on restart.** HMR is disabled and an AOT binary is immutable.
  Fingerprint the profile manifest, patches, lockfile, and `node_modules` metadata so plugin/config
  changes rebuild on the next container start. Cache only in `/tmp` and prune old cache entries.
- **Keep HMR off** under Bun; use restart-based plugin updates. Avoid features that assume hot
  module reload.
- **Avoid micro-tweaks that didn't matter:** `--smol` gave no meaningful idle gain; allocator purge
  alone is only a few MiB without removing the big retained structures.
