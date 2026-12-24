---
title: Controller reconciliation
description: How one controller discovers workspaces, reconciles policy and completes a wake through the router.
---

Open DSH in two tabs for an admitted user with no home. Both navigations can reach the controller, but one UID enters the wake set. A reconciliation pass starts one container. The tabs poll until the controller has checked the actual route, not just the container's running flag.

## Reconcile by UID

`controller/src/main.ts` runs one controller per Compose project. It starts the HTTP listener, Docker event stream and initial reconciliation. The controller serializes inventory passes and coalesces overlapping requests for another pass. Independent UIDs run concurrently within a pass.

1. Restrict published routes using the current registry **before** Docker inventory. A failed registry read cancels pending requests to sleep and skips resource changes. A valid removal also clears queued wakes, policy snapshots, wake and claim files for that UID and invokes Docker cleanup.
2. Discover UIDs from home directories, controller state, known presence records, queued wakes, managed containers and networks, and scoped `UID.config.yml` names. Neither the registry itself nor `UID.cordis.yml` enumerates workspaces to start.
3. Resolve both policy layers and both patch lists as a unit. Reuse an in-memory valid snapshot on error. For a stopped or absent workspace, require a wake, scoped permanent policy, permanent policy with an existing home, or due deadline. Discovering a stopped container alone is insufficient.
4. Prepare directories and publish inputs. Clear old reports before starting a stopped workspace. Repair peer attachments for a running one. A per-user failure normally drops that candidate without blocking other users. A failed inventory can leave the previous routes in place, subject to step 1.
5. Publish candidate routes. Probe status through L2, process presence and sleep, then publish direct routes. Only a second probe through each direct route completes a wake. This distinguishes a running process from a route the browser can use. A core restart inside the same container needs no second provisioning operation.

## Events and timers

The controller watches controller policy, the registry parent and running users' report directories. It also listens for managed container `start`, `die` and `destroy` events. Watch notifications and wake requests queue a pass after 25 ms. A failed event stream reconnects after a one-second delay. Ordinary Engine requests have a ten-second timeout.

After a pass, the fallback timer normally waits ten seconds, or one second for queued wakes or pending sleep requests. It shortens the wait for stopped workspaces approaching a saved deadline, retrying after one second if the pass already crossed the threshold. Watch failures therefore need not lose a change. These delays are not bounds on convergence: inventory, file I/O, probes and router reloads take time.

The controller keeps readiness, queued navigations, idle observations and last-good policy in memory. It reconstructs the rest from [storage](/architecture/storage). A client that stops polling before a controller restart can lose a queued wake. There is no retry budget or separate provisioning failure page.

## Limits of the policy descriptions

- **Disabled sleep does not disable validation.** A malformed timeout invalidates the layer even if `enabled` is `false`. Only use of the timeout is disabled.
- **The wake lead is a threshold, not a punctual alarm.** The controller attempts a start when a known deadline is at most 30 seconds away. It cannot guarantee readiness by then.
- **A null deadline is not always a cancellation.** A report with the `startup` blocker leaves the existing wake record alone. An authoritative non-startup report can clear it even when the status probe fails.
- **Publishing a commit does not prove shutdown.** A workspace can still veto exit during the final check. The controller waits for observed exit or claim expiry rather than forcing idle shutdown.

## Reference process settings

The container listens privately on HTTP port `8080`. These are launch settings for this implementation; another implementation can configure the same peers differently. Defaults below apply to omitted variables, not arbitrary empty strings.

| Environment variable | Value or default |
| --- | --- |
| `PROJECT_NAME` | Required nonempty Compose project name |
| `DSH_PUBLIC_URL` | Required nonempty public URL, passed to the workspace |
| `IDENTITY_HEADER` | `X-Forwarded-Email`; one or more ASCII letters, digits or hyphens |
| `REGISTRY_PATH` | Omit for authentication-only admission; reference stack uses `/config/allowed_ids` |
| `WORKSPACE_IMAGE` | `ghcr.io/paranoidphantom/cloud-dsh-workspace:latest` |
| `DOCKER_SOCKET` | `/var/run/docker.sock` |
| `CONTROLLER_SERVICE`, `CONTROLLER_URL` | `controller`, `http://controller:8080` |
| `L2_SERVICE`, `L2_URL` | `workspace-router`, `http://workspace-router:8081` |
| `WAKE_TEMPLATE` | `/app/controller/templates/waking.html` in the image |
| `LLM_PROXY_SERVICE` | Missing or empty disables integration. The stack passes `COMPOSE_PROFILES` as one service name; use `llm-proxy`, not a list. |
| `KEY_PATH` | `/secrets/workspace.key` |

The controller reads `/config` with proxy policy hidden. It writes `/users`, `/runtime`, `/state`, `/routes` and, with inference enabled, the shared key directory. Only it mounts the Docker socket. See [networking](/architecture/networking).

## Replacement checklist

- Consume [verified identity](/contracts/identity), [admission](/contracts/admission), [policy and patches](/contracts/configuration) and [presence](/contracts/presence).
- Serve fallback HTTP, publish routes and consume both [router probes](/contracts/routing) from the [workspace HTTP interface](/contracts/workspace-http).
- Discover and reconcile [Docker resources](/contracts/docker); provide [workspace startup inputs](/contracts/provisioning), [resolved configuration](/contracts/configuration) and optional [inference credentials](/contracts/inference-auth).
- Coordinate [sleep, acknowledgement and scheduled wake](/contracts/sleep); retain [persistent state](/contracts/persistence) when replacing either side.
