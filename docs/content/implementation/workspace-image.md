---
title: Workspace image
description: Package DSH and its tools, preserve user data and supervise the compiled core.
---

To check the workspace package and build the Linux amd64 image, run from the repository root:

```sh
bun test workspace-image
docker build --platform linux/amd64 -f workspace-image/Dockerfile .
```

The tests use local fixtures and mock endpoints. The image build compiles the stock core and launcher, then checks the CLI version and stock file permissions as `node`.

## Persistent and replaceable state

| Container path | Source and ownership |
| --- | --- |
| `/home/node` | `users/<uid>/workspace/`, the user's files and initial working directory |
| `/dsh-home` | `users/<uid>/dsh-config/`, persistent DSH home, including `profiles/web/` |
| `/core-cache` | `users/<uid>/cache/`, disposable [compiled cores](/implementation/compilation) |
| `/etc/cloud-dsh` | Read-only controller inputs: `config.yml`, `global.cordis.yml`, `user.cordis.yml`, `sleep.json` |
| `/run/cloud-dsh` | Writable [bookkeeping reports](/implementation/bookkeeping): `presence.json`, `sleep-ack.json` |

The image provides Git, SSH, Python, common shell tools, Chrome and Chrome DevTools MCP. The host registers `chrome-devtools` with `mcpManager` over stdio, requesting headless Chrome with an isolated temporary profile. Third-party tools use Node and pnpm. DSH and `/usr/local/bin/dsh-start` run as Bun AOT executables.

## Launcher

Set `DSH_PUBLIC_URL` to the workspace's public origin. The launcher accepts HTTP and WebSocket traffic on `3080` and forwards it to the core on loopback port `3081`. It intercepts the launch line for this origin and suppresses token-bearing URLs in child logs. Both `/_cloud-dsh/status` and `/_cloud-dsh/route-ready` return `503` until the current generation emits a launch token, then `200`. The launcher clears readiness before stopping a core, forwards termination signals and stays up across replacements. L2 and the controller handle cold starts.

The launch token is exchanged for DSH's signed browser cookie through the outer listener. The listener preserves the upstream `Set-Cookie`, adds `Secure` for an HTTPS public URL when the upstream omitted it, and performs the first redirect as a same-origin page. It rejects a mismatched `Host` before forwarding ordinary traffic. The cookie, rather than the short-lived launch token, is reused by the browser after a core replacement.

## Compose DSH without overwriting the profile

The [upstream loading order](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/docs/user/develop/basic/publish.md) puts home and invocation patches **after** the user profile. Passing administrative defaults as final invocation patches would override the user.

To implement [patch precedence](/api/cordis), the launcher snapshots the two administrative patches in a private temporary directory at startup. A hook in rc.4's `loadProfileDirectory()` adds them as synthetic layers after real bundles. `readProfilePatches()` then applies the editable profile and home layers, followed by the image's HMR overlay. The native settings editor sees the same inherited layers. The launcher never copies defaults into the user's patch.

On an empty home the launcher writes `.cloud-initialized` before attempting each [starter plugin](/api/controller) through the stock `plugin --profile web add` command. A failed install is logged and the next spec is attempted. Any existing home skips this step, including after removal of a starter.

## Host integration

`hostCtx.plugin()` attaches bookkeeping outside the loader inventory. `webserver/index-inject` adds the [runtime notices](/api/workspace#built-in-runtime-notices) to the authenticated page. The script checks status once a second and reloads when the generation changes. An authenticated, same-origin `POST /_cloud-dsh/restart` records approval for the currently staged build only.

The launcher reports startup. The host counts authenticated `/api/remote.mux` connections, checks agent inboxes, active turns, jobs and terminals, and asks DSH for the first active schedule in execution order. It publishes changes and a five-second heartbeat by atomic rename. All report times use Unix seconds. The [sleep claim](/implementation/bookkeeping#claim-an-idle-workspace) closes admission before inspection. The host rechecks the deadline and blockers on commit; the launcher requires the matching generation, ID and expiry before exiting.

A repeated sleep request cannot revise an acknowledged wake time or revive a rejected claim. The controller must issue a fresh claim with a new ID.

With `CLOUD_DSH_LLM_TOKEN`, the host requests the [managed catalog](/api/llm-proxy#workspace-requests) at startup and every ten seconds from `CLOUD_DSH_LLM_URL` (default `http://llm-proxy:8080`). A separate `PiAiAdapter` uses rc.4's profile resolver and the workspace token. It registers [managed routes](/api/llm-proxy#managed-providers-in-dsh) with `llm` outside the configurable provider directory. Empty or failed discovery withdraws managed routes; personal settings remain independent.

The rc.4 Settings client already joins live adapter routes with the configurable provider directory and refreshes on `llm/adapters-updated`. Its normal editor skips routes without a settings namespace. A version-checked client hook renders active `cloud-dsh-` routes without a namespace as read-only cards in that same list. It does not create profile rows or fetch a second catalog.

## Compatibility gate

Pin DSH `0.3.0-rc.4`, Bun `1.5.0`, pi-ai `1.9.0`, and Chrome DevTools MCP `1.16.0`. The image applies release-checked source transforms only to the published files and fails if a version or anchor changes. The pi-ai transform carries Gemini tool-call thought signatures through replay. Native `dsh-hmr` handles profile changes without Node module eviction. See [core replacement](/implementation/compilation) for the AOT boundary.

For Voice Input, test **Prepare** as well as enabling the bundle. SenseVoice starts its inference worker only during preparation. Launch the installed `lib/worker.js` with `/usr/local/bin/bun`: inside the AOT core, `process.execPath` would restart the DSH CLI and the worker URL would point inside `/$bunfs/`.

Local macOS arm64 AOT checks exercised a local bundle install and removal, plugin toggles, settings persistence, terminal creation and closure, schedule reporting, sleep commit, Chrome reconnection and a mock Chat Completions turn followed by provider withdrawal. `cloud-dsh-host` was absent from plugin and bundle listings; disabling and removing it returned `unknown-plugin` and `not-removable`. The MCP probe listed Chrome DevTools tools.

The Linux amd64 Docker image, Chrome execution on Linux, reconnect through L2 and full interactive session restoration remain unverified. The local run warned about a missing signed macOS computer-use helper. rc.4 disables that row on Linux.
