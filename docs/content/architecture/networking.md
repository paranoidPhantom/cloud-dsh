---
title: Networking and trust boundaries
description: Trace the public edge, private transit and per-user bridges, including the optional admin and inference paths.
---

To see why a workspace cannot choose another user's route, follow `workspace-router` across networks. It receives trusted requests on **transit** and connects to each launcher over that user's **bridge**. Its listener binds only to the transit address, even after the controller adds more interfaces.

```text
Public :80 / :443
  └─ L1 Traefik
     └─ edge ── auth-proxy :4180
        ├─ administration (optional) ── admin :3000
        └─ transit ── L2 workspace-router :8081
           ├─ transit ── controller :8080 ── Docker socket
           ├─ bridge 123 ── launcher :3080 ── local DSH :3081
           └─ bridge 456 ── launcher :3080 ── local DSH :3081

Workspace 123 ── bridge 123 ──┐
                              ├─ llm-proxy :8080 (optional) ── inference ── upstreams
Workspace 456 ── bridge 456 ──┘
```

The drawing shows connections, not a shared user network. Each launcher belongs to just one bridge. See the [request overview](/architecture/overview) and [deployment guide](/guides/deployment).

## Who can assert a UID?

`deploy/compose.yml` publishes only L1's ports. L1 redirects HTTP, terminates HTTPS for `PUBLIC_HOST` with an ACME HTTP challenge and forwards to `auth-proxy:4180` over `edge`. Internal HTTP relies on the host and network membership for trust.

The auth proxy uses Telegram OIDC (`https://oauth.telegram.org`, `openid profile`, S256, audience claim `aud`). `emailClaim: id` puts the Telegram identifier in the session's `email` field. `preserveRequestValue: false` replaces the configured request header from that field. The default upstream passes the public host and WebSocket upgrades to `http://workspace-router:8081`.

**Admission caveat.** The pinned [oauth2-proxy validator](https://github.com/oauth2-proxy/oauth2-proxy/blob/v7.15.6/validator.go) reads `allowed_ids` as CSV, trims and lowercases the first field and compares case-insensitively. A CSV parse error can leave the prior map in use. This is not the core's [exact, whole-file validation](/contracts/admission). Numeric Telegram IDs avoid the case difference. A successful login alone does not establish current workspace or admin access. The stack fixture uses string IDs from a mock issuer, not live Telegram.

The internal `transit` network connects auth, L2 and the [controller](/architecture/controller). L2 listens at `172.30.240.2:8081` by default and watches `/routes` read-only. The controller writes `workspaces.yml`, handles fallback and probes L2 using the same identity field. A peer with access to that listener could assert a UID without signing in. Only the controller mounts the Docker socket.

## What a workspace can reach

Compose declares no workspace service. The controller creates a bridge per UID and attaches L2 and, when available, the optional proxy. The workspace has outbound connectivity for personal providers. It does not join `edge`, `transit`, `administration`, `inference` or another user's bridge. The router and proxy are trusted peers on every attached bridge: the [launcher](/contracts/workspace-http) can establish a DSH owner session for a caller that reaches it with the public host.

`llm-proxy` starts on `inference`, not `transit`. On each attached bridge it answers as `llm-proxy:8080`. It authenticates a workspace token independently of the browser session. Its deployment key mount is read-only. Only the proxy receives the upstream environment, and only its policy subtree is writable in its config mount. The controller hides that subtree; the proxy hides controller policy; auth hides both. See [storage and recovery](/architecture/storage).

## Optional administration

`_product/proxy.compose.yml` adds `auth-proxy` to an externally managed network shared only with `admin` from `_product/compose.yml`. The operator creates it as internal. The overlay replaces the entire embedded auth configuration, retaining the workspace upstream and adding [opt-in routing](/contracts/identity#opt-in-routes) to `http://admin:3000`. The panel has no published port, Docker socket or direct connection to a workspace. Its writable config mount lets it change admission and upstream destinations. Treat that authority as access to inference credentials.

**One hostname means one browser origin.** Network and file isolation do not isolate scripts in a signed-in browser. Code served from the administrator's workspace can act as that administrator on the same origin. Use trusted collaborators and run only trusted code there. See [administration setup](/guides/administration).

`deploy/tests/compose.test.ts` checks rendered network settings, mounts and header injection. `_product/compose.test.ts` compares the overlay's login and workspace settings with the core and checks the public exceptions and rewrites. These are configuration checks, not requests through a running overlay. See [stack coverage](/guides/distribution#exercise-a-candidate-set).

## Replacement checklist

Keep the [public origin and UID mapping](/contracts/persistence) across a cutover. Browser sessions may need renewal.

- **Public ingress:** Preserve [host and HTTPS handling](/contracts/identity), redirects, cookies, origin, [workspace upgrades](/contracts/workspace-http) and optional [MCP streaming](/contracts/admin-mcp). Keep trusted listeners private.
- **Authenticator:** Preserve the [verified UID handoff](/contracts/identity), [admission](/contracts/admission) and the split between [browser administration](/contracts/administration) and [machine routes](/contracts/admin-mcp). Pass [workspace traffic](/contracts/workspace-http) to the [private router](/contracts/routing). Check both core and overlay configurations when changing login settings.
- **Workspace router:** Match the [verified UID](/contracts/identity), consume [controller route snapshots](/contracts/routing) and preserve both probes, fallback and [direct traffic](/contracts/workspace-http). Retain [Docker discovery and network bindings](/contracts/docker) and the [launcher address](/contracts/provisioning). Keep the trusted entry point off user interfaces. The [inference path](/contracts/inference-auth) does not traverse L2.
