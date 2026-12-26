---
title: Replacing the workspace core
description: Apply profile changes live and reuse compatible AOT executables.
---

Enable Terminal, disable it, then enable it again. DSH changes the active services on the running core. The launcher can rescan the profile each time, but the stock executable already includes the code. Installing a third-party bundle can instead produce an [owner restart offer](/contracts/workspace-http#owner-updates).

## Why compile a core?

The [workspace image](/architecture/workspace-image) uses Bun AOT to limit startup time and per-workspace memory. Compiling only the image's initial plugin selection would make ordinary toggles expensive. Compiling every user's packages into the image would tie an image release to each install. Instead, the image includes a stock executable and the launcher builds additional executables per workspace. The cost is a separate discovery and compilation path, plus compatibility work for DSH's Node-specific behavior.

In stock mode, `workspace-image/src/discover.ts` resolves the web template and the inserted rows from shipped optional bundles, including disabled choices. It resolves optional layers separately so their overrides do not change the default selection. Platform guards exclude unavailable rows. Experimental Inspector is excluded because its worker relies on Node loader internals; the plugin-manager hook refuses to enable it.

DSH can insert rows at runtime that no bundle names. For example, adding an MCP server inserts `@deepseek-ai/dsh-mcp-manager/server`. For packages already selected for stock compilation, discovery scans explicit `.js` and `.mjs` exports with a string or `default` target. It includes modules with a named `apply` export without executing them. It skips `./client` and wildcard exports.

`src/compile.ts` compiles the CLI wrapper and sorted resolved entrypoints with `root: '/'` and `aotAllowCodeFromDisk: true`. The compatibility plugin in `bun-compat/` maps `/$bunfs/root/` URLs back to absolute disk paths, anchors package manifests on disk and adapts Cordis resolution. Profile dependencies can resolve beside the importer or from the installation. Browser bundles are read from disk on demand. A compiled core still needs the installation and the user's packages.

Other shims use `Bun.Terminal` for `node-pty`, adapt TypeScript stripping and process hooks, select the CommonJS `rrule` entry and supply missing dispatcher shutdown methods. They do not implement Node's internal module jobs. Voice Input needs a separate test: **Prepare** starts SenseVoice via `/usr/local/bin/bun` with the installed `lib/worker.js`. Using `process.execPath` would relaunch the compiled DSH CLI, and a worker path derived from `import.meta.url` would point inside the executable.

## Live changes

[DSH's plugin manager](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/packages/boot/plugin-manager/README.md) records row toggles in the profile patch and bundle selections in `package.json`. [Native HMR](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/packages/boot/hmr/README.md) serializes reconciliation and calls `recomposeProfile()`. Activation and code replacement are different events. The `src/hooks.ts` changes for `0.4.0-alpha.1` account for that distinction:

- Preserve native restart reasons. When Node module comparison is unavailable on Bun, accept a comparison result only if all required rows are active. Missing comparison results still require restart.
- Before a settings edit, the config editor checks whether the active plugin rows on disk already differ from the running profile, including nested preset plugins. A mismatch blocks the edit. The edit itself and its rollback can add or remove rows. DSH still checks activation.
- A new disk plugin can run before optimization. A specific disk-to-compiled import failure becomes a warning with restart required. Other import errors propagate. Updating an existing package uses the install-over-existing path and signals restart rather than claiming live module eviction.
- For a removed installed bundle, defer physical deletion in `profiles/web/.cloud-removals.json`. Re-enabling cancels that entry. While stopped, `src/profile.ts` checks that the package is still a dependency and no longer selected, validates the name and runs `pnpm remove` in the profile. A failed removal can interrupt startup; it is not a best-effort starter install.

## Discovery

The launcher checks for changes about every 250 ms. Its stamp includes startup patch and telemetry inputs, plus inode, modification time and size for the profile manifest, compatibility file, profile and home patches, pnpm lock and modules metadata, and removal queue. A plugin-manager event supplies a separate change ID. A new observation aborts superseded helper work, clears the previous approval and queues another scan. It does not stop the running core. Editing a linked source file alone need not trigger a scan.

Discovery copies profile metadata and patches into a temporary home, links the installed modules and calls the same native profile composition functions as startup. It restores relative plugin file URLs to the real home. It walks groups and agent presets without starting plugins or evaluating arbitrary `!!js` conditions. Known platform guards and literal disables can exclude rows. A skipped selected bundle or a missing resource fails discovery.

For each required custom entrypoint, a non-AOT build records resolved inputs. The fingerprint includes paths, file contents, imports and nearby package manifests outside the immutable installation. The scan can retain previously compiled, unchanged disabled entries. It tracks contributing bundles so removing one does not drop code still supplied by another installed bundle.

## Per-workspace cache

`/opt/dsh/runtime` identifies the DSH version, Bun version and revision, CPU architecture, installation lockfile, transformed files, worker, workspace sources, shims and overlay. The cache key hashes that runtime and the sorted custom entrypoint paths and fingerprints. Ordinary model, display or configuration values are not cache inputs. A setting that changes the required modules can still change the result.

1. On wake and rescan try the running core, exact target, previous successful launch, stock, then other recent builds. Check executable access, manifest runtime, resource existence, recomputed composition and custom directory name. A superset works only if it includes every required entry and **all** its custom fingerprints still match available code. These checks are for reuse, not a trust boundary for user-built executables.
2. On a miss, compile in a separate process under `/core-cache/build-*`. Rediscover before publication to catch changes during compilation. Publish the completed `core` and `manifest` together by directory rename to `/core-cache/<sha256>/`. The manifest records resources, entries, fingerprints, names and bundle contributions, not a copy of the user's settings or credentials.
3. Touch local builds on staging or launch. At startup remove interrupted build directories. Prune at startup and staging to three completed custom builds by least recent use, protecting the running, staged and previous successful paths as applicable. The stock build is separate. A completed build survives sleep without a live launcher or persisted approval.
4. Record the selected path in `/core-cache/current` only after a launch token and matching recent host facts without `startup` or `presence-error`. This is a recovery hint within one workspace, not a portable format. See [persistent state](/contracts/persistence).

## Replacement

When a different build is available, `Replacements` issues a fresh key for that staging operation. [Bookkeeping](/architecture/bookkeeping) records the owner's approval in the launcher's temporary directory. The launcher checks the key, a matching host generation, facts at most five seconds old and absence of a live sleep claim. It changes status to `restarting` and waits for the host to close admission and report the same key with a check time at or after the restart request. Approval permits interruption; the launcher does not wait for an idle workspace.

Before stopping, another scan checks the revision, change ID, staged executable and coverage. Failure triggers a rescan with the original core still serving. On success the launcher stops the old process, finishes pending removals, clears approval and repeats wake discovery against the resulting profile. This final selection can differ from the staged path. File edits and process shutdown are not one transaction.

## Failure and recovery

An optimization failure leaves an existing core running with `failed` status. On a cold compile failure, the launcher can attempt the last usable build if its compiled inputs are still valid, even if it lacks a new entrypoint. Otherwise it tries stock. If discovery fails before validation it only tries stock. Fallback reads current settings and reports the failed optimization; it cannot repair a broken DSH profile. A child that exits unexpectedly ends the launcher rather than triggering a sequence of rollback launches.

Fixture tests cover graph selection, activation checks, cancellation, approval invalidation, deferred removal and eviction. Use the [core compatibility scenarios](/contracts/workspace-http#core-compatibility-scenarios) for externally visible effects across a real restart.

## Replacement checklist

- Reopen the [mounted home](/contracts/provisioning) with existing [profile state](/contracts/persistence) and honor [administrative input precedence](/contracts/configuration). Cache layout and compiler choice are internal.
- Expose [readiness, generations and owner approvals](/contracts/workspace-http). Report [work that blocks sleep](/contracts/presence) and coordinate replacement with [sleep claims](/contracts/sleep).
- Retain the [workspace's other interfaces](/architecture/workspace-image#replacement-checklist) across a core change; changing the core is not a new controller provisioning operation.
