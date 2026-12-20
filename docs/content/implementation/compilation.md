---
title: Replacing the workspace core
description: Reuse compatible executables and rebuild the core when the plugin set changes.
---

A user installs a plugin during a turn, then disables it before compilation finishes. The turn continues. The launcher cancels the superseded build and only the latest composition can become active. This is a process replacement, not hot replacement of modules inside DSH.

## Startup

`/core-cache/current` points to the last core that reported successful startup. It names `/opt/dsh/stock` or a `/core-cache/build-<random-id>` directory containing `core`, `manifest` and `patches`. The launcher checks execute permission, snapshot existence, runtime compatibility and the presence of recorded package manifests, bundle patches, entrypoints and declared client files. It removes abandoned build directories at startup.

Start a compatible cached core immediately. If the input revision changed, compare the saved and fresh native rows. Use fresh settings for the same plugin set, or boot with the saved patches while building the new composition. Reject live settings reconciliation that would activate pending plugin changes. Without a usable cache, discover first and use the stock executable only for a matching graph. Otherwise compile before launch. Failed first builds exit with a diagnostic.

Separate runtime compatibility from plugin composition. The runtime digest includes the pinned DSH release, Bun version and revision, architecture, transformed upstream files, Bun compatibility shims, built-in TypeScript sources and patch file. The graph digest includes plugin identity, enablement and resolved package versions/entrypoints, while ordinary provider or status configuration is excluded. A cached executable that refers to an uninstalled package is rejected before launch. `/core-cache` is disposable persistent state; the profile and user files remain authoritative.

## Replace a running core

1. Detect installation, removal, enable and disable operations while running, including in permanent workspaces. The plugin-manager changed event and profile/package fingerprints trigger discovery; managed model refreshes and presence changes do not. Distinguish changes in the active plugin set from ordinary model or status changes.
2. Invalidate any staged replacement and cancel an older compile, including its discovery process. Do not let a late result supersede the newest request.
3. Copy profile metadata and patches into a temporary home, link installed modules for resolution, and call the native profile loader and `composeEntries()`. Traverse groups and lazy presets, recognize rc.4 platform guards and restore relative plugin URLs to the real home. Discovery does not execute arbitrary `!!js` conditions or start plugins, listeners or schedules. Compile in a separate process with the Bun shims from `workspace-image/bun-compat/`, `root: '/'` for disk URL mapping and `aotAllowCodeFromDisk` for runtime dependencies. Report compilation through [bookkeeping](/implementation/bookkeeping).
4. Stage the result only if it still matches the desired composition. If work is active, explain the delay. Open terminals, pending input, turns, jobs and imminent scheduled work block automatic activation. A connected browser alone does not.
5. For automatic activation, prevent new work and verify the idle condition again. The user may instead explicitly [restart now](/api/workspace#built-in-runtime-notices) and interrupt work. Notify clients before disconnecting them.
6. During the final check the host rejects new HTTP/RPC work, stream opens and incoming stream items, and delays scheduled delivery. The launcher waits for the old process to exit, finishes deferred package removals, then verifies the staged directory and inputs again. A change here forces fresh discovery. Never run two live cores against the same home.

On discovery or compilation failure, retain a running core and show a diagnostic. Cancellation terminates the helper process group. The launcher compares the request identity and input revision before staging. The plugin manager deselects a removed bundle immediately and records the package in `.cloud-removals.json`; re-enabling cancels removal. Only the stopped-core path runs `pnpm remove`, including on the next launch after interruption.

Provisional timings: treat a schedule within 30 seconds as imminent and allow at least 1.5 seconds for the restart notice. The launcher requires a fresh report taken under the matching fence after that interval.

Local supervisor tests with mock compiler processes verified that a failed first build exits with code `1` without publishing a cache pointer, and that a superseded compiler is cancelled before the next build runs. Verify peak memory, concurrent changes during a real compile, failed first boot and process interruption on Linux before relying on this lifecycle.
