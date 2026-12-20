---
title: Controller reconciliation
description: Manage workspace containers, routes, sleep and scheduled wakes by UID.
---

For an admitted user opening DSH for the first time, the controller has no preexisting container or scoped file to look up. Use the trusted UID to resolve [workspace policy](/api/controller), initialize persistent storage, and start exactly one workspace even if multiple tabs connect together.

`controller/src/main.ts` is the Bun entry point. Build `controller/Dockerfile` with the repository root as context. Run `bun test controller/tests` for local Engine socket and L2 HTTP doubles. The top-level `controller/*.ts` files belong to the prototype.

## Reconcile by UID

Reconstruct observed state from managed containers, networks, persistent homes and saved wake times on controller startup. Reconcile on configuration changes, wake requests and container lifecycle changes. Periodic reconciliation must repair missed events.

1. Apply [admission](/api/conventions#admit-or-revoke-a-user) before provisioning, waking or honoring permanent settings. On revocation discard pending wakes and stored wake times, withdraw routes and remove the running resources. Do not wait for idle.
2. Resolve global and scoped policy. An explicit permanent override can introduce a new UID. A global permanent policy applies to provisioned workspaces, not every entry in the access list.
3. For a requested, permanent or due workspace, reuse the stopped container when compatible. Recreate from an updated image on the next wake, preserving the home. Initialize starter content and plugins only for new homes.
4. Attach the isolated network, publish read-only per-user inputs, then start the workspace. Publish direct routes only when ready. Wake completion requires the route to be usable, not merely the container running.
5. For a running workspace, use [presence](/implementation/bookkeeping) to decide whether to stop. Missing or stale reports cannot prove idleness. Persist the next scheduled wake before sleep. Recover overdue wakes after a controller restart.

Run one controller per project. Serialize inventory passes, coalesce repeat requests per UID and process independent UIDs concurrently. Watch policy and registry directories, per-user reports and Docker container lifecycle events. A 10-second reconciliation timer repairs missed events. Shorten the delay for queued requests, pending claims and upcoming wake deadlines.

Discover services by Compose project/service labels. Managed resources carry `cloud-dsh.project`, `cloud-dsh.user` and `cloud-dsh.kind` (`workspace` or `network`). Use a project/UID digest for DNS names so case-distinct UIDs remain distinct. A stopped container's `cloud-dsh.spec` identifies its network ID, local image ID, environment and mounts. Pre-pull the desired image; a changed specification takes effect on the next start. Running containers keep their current image during core replacement.

## Routing

L2 matches the verified UID. Route requests for ready users directly to their workspace. Provide a controller wake path for first navigation and tab reconnection, including users for whom no dedicated route exists yet. Do not require the controller to enumerate all identities up front. The wake page uses a replaceable HTML template.

Publish complete route snapshots through a shared directory readable by L2. A workspace cannot write routes. Verify request handling during startup, concurrent reconnects, revocation, and core replacement. The controller must not turn a brief process restart inside an existing container into a second provisioning operation.

L2 reads `/routes/workspaces.yml` on the `workspaces` entry point. Only the verified identity header selects the UID. The controller publishes these routes in descending priority:

1. `/_cloud-dsh/wake` always goes to the controller. `GET` returns `204` after a successful L2 probe, otherwise `503` with `Retry-After: 1` while starting. Invalid or denied identities receive `403`. An unreadable configured registry returns `503` and withdraws workspace routes.
2. For each running candidate, route `/_cloud-dsh/status` to the launcher on port 3080. The controller probes through L2 using the verified header. Fallback responses to either probe are `503` and never trigger a wake.
3. Once status returns `200`, publish the direct UID route. Require `200` through that route at `/_cloud-dsh/route-ready` before completing a wake. A failed status check withdraws the direct route. Retain the same container while its core restarts.
4. All remaining requests reach the controller. Document GETs (`Sec-Fetch-Mode: navigate` or `Accept: text/html`) queue a wake and serve `controller/templates/waking.html`. The page polls and reloads its original URL. WebSocket upgrades queue a wake and receive retryable `503`. Other fallback requests return `503` without provisioning. `/healthz` reports controller HTTP liveness.

## Files and sleep protocol

Use case-sensitive storage. Mount `/config` read-only, `/users`, `/runtime`, `/state` and `/routes` writable in the controller. The controller inspects its own `/users` and `/runtime` bind mounts for Docker host paths. Create writable workspace directories for UID/GID `1000:1000`; never recursively change existing home ownership.

| Controller path | Workspace path | Access |
| --- | --- | --- |
| `/users/<uid>/workspace` | `/home/node` | Read/write |
| `/users/<uid>/dsh-config` | `/dsh-home` | Read/write |
| `/users/<uid>/cache` | `/core-cache` | Read/write |
| `/runtime/<uid>/inputs` | `/etc/cloud-dsh` | Read-only directory |
| `/runtime/<uid>/reports` | `/run/cloud-dsh` | Read/write |

Publish `config.yml`, `global.cordis.yml` and `user.cordis.yml` by atomic rename. Keep Cordis patches separate and use `[]` for missing patches. The controller leaves a new DSH home empty. Workspace `firstHome` checks for an empty home, writes `.cloud-initialized` before attempting `defaultPlugins`, and owns best-effort installation. Never expose `/state`, `/routes`, the registry, other users' files or the deployment key to a workspace.

All timestamps below are integer Unix seconds. Replace complete JSON files atomically. Reports are untrusted, bounded to 64 KiB and read only as regular files without following symlinks.

1. Every 5 seconds and on changes, publish `reports/presence.json`: `{"generation":"g1","timestamp":1800000000,"clients":0,"blockers":[],"nextExecutionAt":1800000600}`. Use a new generation on restart. Reject future reports and reports older than 15 seconds. Any client, blocker, pending wake, unavailable launcher or imminent execution prevents sleep.
2. Save `{"nextExecutionAt":1800000600}` in `/state/<uid>/wake.json` and arm the [scheduled wake](/api/controller#what-keeps-a-workspace-awake). A fresh explicit `null` removes it. Unknown schedule data must not be published as `null`; a failed report preserves the previous deadline. Keep the deadline through startup until fresh scheduler data arrives.
3. After the idle timeout, withdraw the direct route and publish `inputs/sleep.json`: `{"generation":"g1","id":"unique-request-id","phase":"request","expiresAt":1800000310}`. The claim lasts 10 seconds. The workspace gates new work and rechecks all blockers and scheduled activity before publishing `reports/sleep-ack.json`: `{"generation":"g1","id":"unique-request-id","accepted":true,"nextExecutionAt":1800000600}`.
4. Ignore mismatched acknowledgements. Cancel on rejection, expiry, a new blocker or a reconnect before commit. Cancellation removes the request; the workspace must also release an expired gate independently. Persist the acknowledged deadline before replacing `phase` with `commit` under the same ID, generation and expiry. The launcher rechecks its gate and exits gracefully. The controller never force-stops a workspace for idle sleep. A reconnect after commit queues a wake for container exit. Revocation can force-remove a running container.

## Deployment settings

Use the [private transit network](/implementation/deployment) for the controller, auth proxy and L2. Bind L2's trusted listener **only to its transit address**. The controller attaches L2 and optionally the proxy to each isolated workspace bridge. Workspaces must never reach the trusted listener. Mount the Docker socket only in the controller. Private controller HTTP listens on port 8080.

| Environment variable | Value or default |
| --- | --- |
| `PROJECT_NAME` | Required Compose project name |
| `DSH_PUBLIC_URL` | Required browser origin, passed to the launcher |
| `IDENTITY_HEADER` | `X-Forwarded-Email`; authenticator must overwrite any client value |
| `REGISTRY_PATH` | Omit for authentication-only admission; reference stack uses `/config/allowed_ids` |
| `WORKSPACE_IMAGE` | `ghcr.io/paranoidphantom/cloud-dsh-workspace:latest` |
| `DOCKER_SOCKET` | `/var/run/docker.sock` (Engine API v1.44) |
| `CONTROLLER_SERVICE`, `CONTROLLER_URL` | `controller`, `http://controller:8080` |
| `L2_SERVICE`, `L2_URL` | `workspace-router`, `http://workspace-router:8081` |
| `WAKE_TEMPLATE` | `/app/controller/templates/waking.html` in the image |
| `LLM_PROXY_SERVICE` | Omitted or empty disables integration. Set to `llm-proxy` to enable. |
| `KEY_PATH` | `/secrets/workspace.key`; mount its persistent parent directory writable here and read-only in the proxy |

With the proxy enabled, initialize the shared key once and pass only `CLOUD_DSH_LLM_TOKEN` and `CLOUD_DSH_LLM_URL=http://llm-proxy:8080` for managed inference. A missing proxy process does not block workspace startup. Reattach it under the `llm-proxy` network alias on recovery.

The local doubles do not verify Engine networking, L2 reload timing, the DSH client's WebSocket retry behavior or end-to-end launcher shutdown. Exercise those interfaces with the coordinated images before release.

## Current limits

The controller requires Compose project and service labels for discovery. A queued wake retries until readiness or revocation; there is no retry budget or separate failure page. The controller does not set per-workspace CPU, memory or process limits. Account for those limits when sizing the host.
