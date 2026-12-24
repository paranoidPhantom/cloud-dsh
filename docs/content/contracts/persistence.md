---
title: Persistent state compatibility
description: Replace one service against an existing installation without resetting users, schedules, credentials or counters.
---

Start with a populated installation, not an empty data directory. Replace one service, leaving its neighbors and their mounted data unchanged. The replacement MUST accept the existing shared formats and continue writing what those neighbors read. A private representation MAY change, including through automatic import on startup. Requiring a policy rewrite, a fresh user home or a modified fixture is not compatible.

## Handoff inventory

| Existing state | Writer and cutover obligation |
| --- | --- |
| `config/allowed_ids` and policy files | [Admission](/contracts/admission), [workspace configuration](/contracts/configuration), [inference](/contracts/inference) and [admin](/contracts/administration). Preserve member order, overrides, absence versus explicit values and user case. Never synthesize empty policy on read failure. |
| `users/UID/workspace`, `users/UID/dsh-config` | Workspace. Reopen the same [home and mounts](/contracts/provisioning) with existing file access, DSH data, profile and plugin selections. Preserve user edits, installed content and scheduled work; a launcher replacement must not bootstrap an existing home. |
| `users/UID/cache` | Workspace. Derived, not authoritative. An incompatible cache can be ignored or rebuilt. Loss of cache MUST NOT lose user configuration. |
| `state/UID/wake.json` | Controller. Recover the next execution as specified below, even without an existing container. |
| `runtime/UID/inputs`, `runtime/UID/reports` | Controller and workspace respectively. Preserve directory mounts; reevaluate live [claims](/contracts/sleep) and [presence](/contracts/presence). Regenerate policy copies from sources, not vice versa. |
| Engine resources and `routes/workspaces.yml` | Controller. Rediscover [containers and networks](/contracts/docker); regenerate [routes](/contracts/routing) from current eligibility and probes, not a saved ready flag. |
| `secrets/workspace.key` | Controller creates; controller and proxy read. Keep the same [key bytes and credential format](/contracts/inference-auth) so a running workspace needs no new environment. |
| `config/llm-proxy/UID.usage.yml` | Proxy alone writes. Continue [usage periods, totals and error history](/contracts/usage) from the last successful snapshot. Preserve sensitive file access. |
| Product volume `/data/oauth.sqlite` | Admin authorization service. Preserve registrations, live grants, valid tokens, expiry and revocation across replacement. See [admin MCP state](/contracts/admin-mcp). Do not require clients to register again merely because the implementation changed. |

Preserve the deployed [public origin and verified UID mapping](/contracts/identity). Browser login sessions, live WebSocket connections and in-progress requests are not a portable database format. A client may have to reconnect or sign in again. This does not permit loss of persistent authorization or user state.

## Controller wake record

`/state/123/wake.json` is private to the controller, outside both workspace mounts. The canonical file is a UTF-8 JSON object with one required `nextExecutionAt` field. Example:

```json
{"nextExecutionAt":1800000600}
```

A nonnegative safe integer denotes an absolute Unix second. No file means no saved wake. The current reader also accepts `null` for no deadline; the writer removes the file when clearing it. The current reader treats a zero-byte file as absent, not a valid published record. Nonempty malformed JSON or an invalid deadline can block the UID's reconciliation until repaired. A missing schedule is **not** evidence that the workspace is idle.

For a valid update, replace the whole record before publishing a dependent sleep commit. Do not clear the deadline simply because a start was requested, an old report disappeared or a startup report carries `null`. Follow [presence rules](/contracts/presence) and [sleep recovery](/contracts/sleep). A valid revocation removes the record, not the user's underlying DSH schedule. A later readmission may rediscover tasks after DSH starts.

## Cutover conditions

Use one active owner for each writable role. No fencing or transaction across two simultaneous controllers, usage writers or admin writers is specified. Preserve directory identity and access on the host. A clean replacement can drain the previous writer; a crash can lose buffered usage, queued interactive wakes and in-memory policy fallback. Neither successful publication nor a container restart guarantees a point-in-time backup across services.

## Compatibility scenarios

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| STATE-01 | User file, edited DSH profile and previously initialized home; stopped workspace | Replace workspace image with empty cache and wake | Same file contents, profile and plugin choices; no starter reset |
| STATE-02 | Running user with managed access and a recorded successful usage write | Replace proxy only, then dispatch another eligible request | Existing workspace credential works; previous all-time totals increase, not reset |
| STATE-03 | Running user plus a stopped user with only a saved due record and policy | Replace controller with the same project and binds | Running user rediscovered; due user starts without a visit |
| STATE-04 | Two registered clients with grants, one revoked | Replace admin service retaining authorization state | Unexpired authorized client still works; revoked one remains denied; registrations retained |
| STATE-05 | Stale routes for a removed member and old reports from a stopped generation | Restart controller, then readmit and visit | No stale direct access; start requires new probes and old acknowledgement cannot authorize exit |
| STATE-06 | Valid users with different case-sensitive names | Replace a service and update one user's policy | Both users keep distinct homes, policy and attribution |
