---
title: Replacing the workspace core
description: Apply profile changes live and reuse compatible AOT executables.
---

Enable Terminal, disable it, then enable it again. The stock core already includes its entrypoints. DSH changes the active services without compiling or replacing the process. See [runtime notices](/api/workspace#built-in-runtime-notices) for the owner controls.

## Live changes

The stock build includes the web profile and compatible shipped optional plugins, without selecting them in the user's profile. Exclude the Experimental Inspector bundle: its worker uses Node loader internals. Native `dsh-hmr` serializes profile changes and calls `recomposeProfile()`. Bun lacks Node's module cache. Do not claim live code replacement: distinguish a successful activation from a changed package requiring restart. Disk-loaded plugins can run temporarily but cannot import some compiled dependencies. Keep import failures visible.

The launcher watches profile and package metadata and the plugin manager's change event. Discovery copies profile metadata and patches into a temporary home, links installed modules, uses native patch composition and restores local file URLs. Traverse groups and presets without evaluating arbitrary `!!js` conditions. Never start plugins during discovery. A newer change cancels superseded work and invalidates the old restart approval, not the running binary.

## Per-workspace cache

Keep the stock core in the image and up to three completed custom builds under `/core-cache/<sha256>/`. Each contains `core` and `manifest`. Do not cache Cordis settings or credentials. The runtime digest covers the pinned DSH and Bun versions, architecture, package lock, patched files, compatibility shims and workspace sources. Hash the resolved entrypoints and custom dependency graph, not enablement, display settings or provider configuration. Record the bundles contributing each custom entrypoint so a deferred uninstall does not discard disabled plugins from other installed bundles.

Discover on wake, validate the executable, runtime, resources and code inputs, and reuse a matching build or compatible superset before invoking the compiler. A ready build needs no running launcher to survive sleep. Prefer the running core for live changes it already covers. Compile misses in a separate process with the Bun shims, `root: '/'` and disk loading enabled. Publish complete directories by rename. Remove interrupted builds on startup. Evict by least recent use, protecting the running and staged builds. Never share workspace-built code between users.

## Replacement

Keep `/core-cache/current` pointing at the last successful launch. Show update details only to the owner. Bind same-origin approval to the current staging operation, not the reusable content hash. On approval, fence requests and scheduled delivery, wait for a fresh matching host report and verify the staged inputs before stopping the process. If the graph changed, withdraw approval and keep serving. Finish deferred removals only while stopped. Recheck inputs and cache validity before launching. Never run two cores against the same home. If discovery or compilation fails, retain a running core and report the failure.

On a cold compilation failure, try the last successful build if its compiled inputs are still valid, otherwise stock. If discovery itself fails, only try stock. Use fresh settings and report the failed optimization. This fallback cannot guarantee startup if DSH itself cannot load the profile.
