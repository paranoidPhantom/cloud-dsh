---
title: Built-in bookkeeping
description: Report workspace activity and coordinate a safe shutdown with the controller.
---

Consider a workspace with a hidden browser tab, an open terminal and a job scheduled for tomorrow. Closing the tab alone does not make the workspace idle. After the terminal closes, the controller can sleep it and use the next scheduled occurrence to wake it later.

## Attach to the host

`workspace-image/src/hooks.ts` modifies the pinned CLI boot chunk. With `CLOUD_DSH_GENERATION` set, the CLI calls `hostCtx.plugin(bookkeeping)` after registering `PluginPackages`. A Cordis overlay alone would create loader entries. Hiding a bundle in the [plugin UI](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/packages/client/ui-plugin-manager/README.md) would still leave it in the [manager's inventory](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/packages/boot/plugin-manager/README.md).

Here `cloud-dsh-host` has no managed row, bundle or settings page. This separation prevents accidental management through DSH. It does not make a user's process or reports trusted by the controller.

`src/bookkeeping.ts` attaches the monitor when agents, sessions, the web server and application readiness are available. It registers separate contributions for owner routes, the index script, managed models and [Chrome DevTools MCP](/architecture/workspace-image#browser-integration). A missing optional service need not disable the monitor.

## Observe work

The launcher reports startup while waiting for a launch token. Once the host monitor runs, a 500 ms timer and events for readiness, sockets, schedules, agents and jobs prompt inspection. A busy flag prevents overlapping reads. The host compares the result, update state and readiness with its previous observation and publishes on change or heartbeat. Publication writes a new file with mode `0600` and renames it into place.

- The [web server's upgrade event](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/host/webserver/README.md) runs after admission. A set tracks authenticated `/api/remote.mux` sockets until close, regardless of tab visibility. HTTP polling is not a connected client.
- `src/presence.ts` inspects agent status, next-turn messages and user-sourced next-step messages. It combines saved session IDs and live agent IDs to find running terminals and running or stopping jobs. It also checks unscoped jobs. Optional terminal and job services are queried only when present.
- The monitor asks [DSH Schedule](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/schedule/schedule/README.md) for `list({ active: true, limit: 1 })` and converts the first `scheduledAt` to whole seconds. DSH owns recurrence and delivery. A missing schedule service looks like an empty list. A thrown read or invalid time interrupts reporting instead.

The monitor writes two different views. Private `facts` include a check time and a restart key when admission is closed for replacement. The launcher uses these for [replacement](/architecture/compilation#replacement) and adds an imminent schedule warning to probe diagnostics. Public [presence](/contracts/presence) adds compilation or restart blockers. Staging by itself is not work. On inspection failure the host clears its claim and writes private `presence-error` facts; it does not publish an idle report. The [controller](/architecture/controller) applies idle policy and report freshness independently.

## Close admission before checking sleep

`Admission` is shared by the host and the patched API Gateway and Schedule services. It counts operations around asynchronous work and checks closure against the live clock. This matters when a schedule read outlasts a claim. The [sleep contract](/contracts/sleep) owns the wire exchange, timing and controller decisions.

1. The host closes admission before inspecting a valid request. HTTP middleware rejects new work. A root request or admitted reconnect can interrupt an uncommitted claim. The upgrade hook destroys the socket while closed. Gateway hooks guard prepared invocations, stream opening and incoming stream items. Schedule re-arms its timer while closed and routes manual delivery through the same gate.
2. The host checks clients, active operations, work, schedule, update state and expiry again after asynchronous inspection. It remembers an interrupted ID and compares the next execution with the previously acknowledged time. A changed deadline cannot silently amend the agreement. Rejection or expiry releases the gate unless separately restarting.
3. Only an accepted matching commit produces the private `commit` record. The launcher compares it with the still-live controller input, generation, ID and expiry before exiting. The public acknowledgement alone cannot stop the process. An owner-approved restart uses the same admission mechanism but does not require idle work or exit the launcher.

## Notify the browser

`webserver/index-inject` contributes `src/notice.ts` as a classic script to the authenticated page. It polls status without caching, scheduling the next check one second after each attempt. A changed generation between successful checks reloads the page. Unsuccessful checks leave the loop running. This is independent of the controller's cold-start page and DSH's stream reconnection.

The launcher publishes `update` in its temporary directory. The host serves [owner details and approval](/contracts/workspace-http#owner-updates) from that record. The script checks status agreement before showing details, renders plugin names as text and tracks dismissal in page memory. It sends the displayed key on **Restart**. A successful handler writes `force` for the launcher to recheck. This internal exchange is separate from the operator's [informational status mapping](/api/workspace).

## Refresh managed models

When `llm` is available, `src/models.ts` uses the [workspace credential](/contracts/inference-auth) for [catalog discovery and inference](/contracts/inference). Without a token or with an explicitly empty URL it skips discovery. An omitted URL defaults to `http://llm-proxy:8080`. The first asynchronous request starts immediately; a timer refreshes every ten seconds. Discovery rejects redirects and times out after five seconds. It checks the API, credential variable, models array, display name and base URL before prefixing route IDs.

The adapter retains a separate catalog. Unchanged data requires no registration change. Changed data replaces routes through the registration handle; empty or failed discovery removes them. The image exposes a `PiAiAdapter` using DSH's strict profile resolver, the workspace token and native attachment resolution. The hook reserves `cloud-dsh-` against personal pi-ai entries. The pi-ai transform also carries Gemini tool-call thought signatures through Chat Completions replay.

The [Settings client](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/packages/client/ui-settings-models/README.md) already updates on `llm/adapters-updated`. The client hook renders active prefixed routes with an empty settings namespace as read-only **Managed** cards before editor lookup. It does not create profile entries or fetch another catalog. Personal providers keep their own settings. The proxy authorizes each actual request.

## Replacement checklist

- Use the [workspace mounts](/contracts/provisioning) to publish [presence and schedule](/contracts/presence) and respond to [sleep requests and commits](/contracts/sleep).
- Provide [browser updates, owner approval and client accounting](/contracts/workspace-http) alongside DSH without exposing a removable bookkeeping plugin.
- Consume the [workspace credential](/contracts/inference-auth) and [managed model protocol](/contracts/inference) independently of personal providers. See the [whole-image checklist](/architecture/workspace-image#replacement-checklist) for the surrounding launcher.
