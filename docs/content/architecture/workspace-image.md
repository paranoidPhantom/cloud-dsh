---
title: Workspace image
description: Package DSH and its tools, preserve user data and supervise the compiled core.
---

Open `/` in a new workspace, change a setting, save a session and return after sleep. The image supplies a new running DSH process. The same files, profile, session history and browser signing state come from the user's mounts. The [controller](/architecture/controller) never has to interpret the profile.

## Image and process tree

`workspace-image/Dockerfile` targets Linux amd64. The base is Node `24.24.0` on Debian trixie with Bun `1.5.0` and pnpm `10.34.10`. It installs Git, SSH client tools, Python, common shell utilities and stable Google Chrome. `workspace-image/image/package.json` pins DSH and its pi-ai adapter to `0.4.0-alpha.1`, pi-ai to `1.11.0` and Chrome DevTools MCP to `1.16.0`.

Before upgrading an existing profile, check the upstream [release notes](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-alpha.1) and [pi-ai model catalog migration](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/docs/upgrade-guide/v0.4.0-alpha.1/pi-ai-1-11-model-catalog/guide.md) for affected plugins, model IDs and overrides.

```text
dumb-init --single-child
  /usr/local/bin/dsh-start            persistent launcher, HTTP and WS on 3080
    stock or workspace core          DSH web, loopback 3081
    short-lived helpers              discovery, compilation, package operations
```

The launcher and core are Bun ahead-of-time (AOT) executables. Node remains available to third-party tools. The image builds the launcher, discovers the stock graph, compiles `/opt/dsh/stock/core` and links `dsh` to that stock executable. Its build checks the readable manifest, CLI version and pnpm as `node`. To run the package checks and build from the repository root:

```sh
bun test workspace-image
docker build --platform linux/amd64 -f workspace-image/Dockerfile .
```

`src/image.ts` applies `src/hooks.ts` to **published JavaScript** during the image build, including the version-specific CLI boot chunk and compiled Settings client. The transforms check package versions and require exactly one match per anchor. The build syntax-checks the results. These edits do not rewrite user packages. A release change needs another check against the published files, even if the TypeScript source looks similar.

## Persistent DSH home

`/home/node` is the initial working directory. The launcher sets `DSH_HOME=/dsh-home` independently. Preserve **the whole home**, including hidden files and installed dependencies, across sleep, core changes and image replacement. A copy of the editable patch alone cannot restore a workspace. See [mounts](/contracts/provisioning#directory-mounts), [persistence](/contracts/persistence) and [storage](/architecture/storage).

| Within `/dsh-home` | Reader and purpose |
| --- | --- |
| `profiles/web/package.json` | DSH reads the ordered `dsh.profile.bundles` selection and out-of-tree dependencies. A dependency can be installed but not selected. |
| `profiles/web/cordis.patch.yml`, `cordis.patch.yml` | Editable profile overrides and optional higher-priority home overrides. |
| `profiles/web/node_modules/`, `pnpm-lock.yaml` and `pnpm-workspace.yaml` in the profile | Installed code, package resolution and package-manager policy. Retain referenced local plugin sources too. |
| `profiles/web/compatibility.json` | Optional exact plugin/runtime version exemptions managed by DSH. |
| `.cloud-initialized`, `profiles/web/.cloud-removals.json` | First-home marker and pending [package removals](/architecture/compilation#live-changes). |
| `sessions/`, `storages/`, `.credentials.yaml` | Default session persistence, storage domains including scheduled work, and local credentials. The browser signing grant belongs to DSH credentials. |

The [pinned profile loader](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/packages/boot/app-boot/src/profile.ts) initializes `web` when its manifest is missing. Its [template](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/packages/util/official-bundles/src/bundles.ts) selects `@deepseek-ai/dsh-base` then `@deepseek-ai/dsh-web-app`. Initialization creates missing profile and pnpm files. An existing manifest is not an instruction to reinstall dependencies or regenerate the template. DSH can normalize recognized old shipped selections. Keep the web startup, listener, connection, token provider and client modules functional when customizing the profile.

## Startup and shutdown

1. `src/launcher.ts` derives the origin and host from `DSH_PUBLIC_URL`. It creates a temporary directory for the launcher's lifetime and copies any administrative patches there. `CLOUD_DSH_DEFAULTS` and `CLOUD_DSH_RUNTIME` point to that directory. The launcher starts the outer listener before package work.
2. It reads `defaultPlugins`, reports startup and applies the [first-home rule](/contracts/provisioning#startup-and-return). Each attempt runs the stock `plugin --profile web add` with one spec. It finishes deferred removals while stopped, cleans interrupted builds and starts [core selection](/architecture/compilation). Helpers have separate process groups, a 180-second timeout per invocation and empty managed inference variables.
3. For each launch it resets readiness and passes a fresh `CLOUD_DSH_GENERATION` to one child. The child runs `web --patch /usr/local/lib/bun.patch.yml --no-open --port 3081 --trusted-host <host> --public-url <origin>`. The [web bundle](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/packages/bundle/web-app/cordis.patch.yml) obtains these values through `webStartup`. Replacing those rows' `config` can break this wiring.
4. `src/launcher-http.ts` strips terminal controls and recognizes `dsh web: <origin>/?token=<token>` with a nonempty URL-safe token. Only the current live child's launch line enables forwarding. The launcher suppresses lines containing `?token=` or `&token=` from relayed output. Listening on the inner port alone never establishes readiness. There is no separate launch-line timeout.
5. On `SIGTERM` or `SIGINT` the launcher cancels helpers, clears readiness, signals the child and waits for close, escalating to `SIGKILL` after 30 seconds. It then closes the listener and removes the temporary directory. An unexpected core exit ends the launcher with failure. An approved replacement keeps the launcher running.

## Compose DSH without overwriting the profile

The [DSH composer](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/packages/boot/app-boot/src/profile-context.ts) reads bundle layers, the editable profile, home and invocation patches in that order. Passing administrative defaults as `--patch` would override the user.

To implement [Cordis precedence](/api/cordis), the `dsh-app-boot` hook adds synthetic `cloud-dsh-global` and `cloud-dsh-user` layers after the real bundles in `loadProfileDirectory()`. Both use DSH's overlay parser. The CLI boot hook excludes these layers from `startedBundles`. Discovery, runtime and the native editor see the same inherited settings. A core-only restart reuses the snapshot.

The image's final `bun.patch.yml` enables `hmr` with `root: []`. Upstream can still append its telemetry disable patch. [App boot](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/packages/boot/app-boot/README.md) can skip an unavailable bundle or warn about an optional plugin. Invalid profile patches or failure of an enabled required entry can prevent startup. The compiler treats skipped bundles more conservatively than DSH itself.

## Browser integration

`deploy/compose.yml` preserves the public Host and enables upgrades through the authenticator. The [private router](/architecture/networking) selects the workspace. The launcher uses manual redirects and forwards HTTP to loopback without `Connection` or `Accept-Encoding`. It performs the [browser exchange](/contracts/workspace-http#browser-session-and-forwarding) privately. DSH bases its cookie's Secure attribute on the **inner** listener, so the launcher accounts for public HTTPS.

For upgrades the launcher constructs a second WebSocket, regenerating handshake fields rather than forwarding `Sec-WebSocket-*`. It queues up to 128 messages while connecting upstream and closes on overflow. The outer HTTP and WebSocket listeners disable idle timeouts. DSH owns the mux and its logical streams. [Bookkeeping](/architecture/bookkeeping) counts admitted sockets, injects browser notices and serves the owner routes.

The host registers `chrome-devtools` with `mcpManager` over stdio. Chrome DevTools MCP launches `/usr/bin/google-chrome-stable` headless with an isolated temporary profile, usage statistics off and `--disable-dev-shm-usage`. This browser is a workspace tool, separate from the user's DSH browser session.

## Verification limits

`workspace-image/tests/` uses local fixtures, mock endpoints and fragments of published code. `deploy/tests/stack.test.ts` exercises candidate images with fixture login, manual cookie handling and a real `$events` exchange. Neither simulates browser cookie policy across an external provider redirect. In particular, [rc.4 source checks](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/client/connection/src/api-request-trust.ts) refuse `Sec-Fetch-Site: cross-site`. The launcher forwards this header. Verify a real login into an already running workspace as well as a cold visit: a `403` on the first root request never reaches the `401` exchange.

Fixture and stack tests do not establish Linux Chrome execution, Voice Input preparation, full interactive session restoration or browser reconnection across a live routed replacement.

A local macOS arm64 AOT smoke check on DSH `0.4.0-alpha.1` verified stock core compilation, the CLI version, launcher readiness and the idle presence report. The run warned about a missing signed macOS computer-use helper. The Linux amd64 image and the interactive checks were not verified for this release.

## Replacement checklist

- Consume the controller's [launch inputs](/contracts/provisioning) and [configuration](/contracts/configuration). Run on the supplied [workspace bridge](/contracts/docker). Read existing [persistent data](/contracts/persistence) and leave it usable by the next image.
- Serve [probes, DSH HTTP, mux and owner controls](/contracts/workspace-http) to the router and browser. Accept the [public authority](/contracts/identity) and participate in [routed readiness](/contracts/routing).
- Publish [presence](/contracts/presence), consume [sleep requests and commits](/contracts/sleep), return acknowledgements and exit on accepted commit.
- With managed inference, consume [workspace credentials](/contracts/inference-auth) and the [catalog](/contracts/inference), then send model requests through that proxy. Exercise the personal-provider path without it too.
