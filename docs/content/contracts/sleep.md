---
title: Sleep negotiation and wake recovery
description: Coordinate a reversible idle request, a final commit and a scheduled or interactive restart.
---

For a workspace with `sleep: {timeout: 5s}`, publish fresh idle reports for more than five seconds. Observe the request through the read-only input mount. Do **not** poll the wake URL to check for sleep: that poll is a visit.

```text
ready, idle  ── timeout ── request ── accepted + deadline saved ── commit
   ▲                         │                                      │
   └── reset idle ───────────┘                                checked exit
       rejection, visit, expiry, activity                           │
   ▲                                                                ▼
   └── start and probe ── queued visit or due deadline ─────── stopped
```

## Wire files

Paths below are relative to `/runtime/123/` on the controller. Use the same [mounts](/contracts/provisioning) for each UID. Replace whole JSON files atomically. Time values use whole Unix seconds. The controller owns `inputs/sleep.json` (`/etc/cloud-dsh/sleep.json` in the workspace):

```json
{"generation":"g1","id":"claim-1","phase":"request","expiresAt":1800000310}
```

The workspace owns `reports/sleep-ack.json` (`/run/cloud-dsh/sleep-ack.json`), subject to the [report envelope](/contracts/presence#report-envelope):

```json
{"generation":"g1","id":"claim-1","accepted":true,"nextExecutionAt":1800000600}
```

| Field | Required in | Rule |
| --- | --- | --- |
| `generation` | Both | Nonempty string matching the current presence generation |
| `id` | Both | Nonempty opaque string, distinct for each new claim. Acknowledgement echoes it exactly. |
| `phase` | Claim | `request` or `commit` |
| `expiresAt` | Claim | Safe integer, request time plus 10 seconds. A live claim satisfies `now < expiresAt <= now + 10`. Commit does not extend it. |
| `accepted` | Acknowledgement | Boolean. Only literal `true` can permit commit. |
| `nextExecutionAt` | Acknowledgement | Rechecked [deadline](/contracts/presence), nonnegative safe integer or `null` |

No expiry or phase is needed in the acknowledgement. The controller MUST correlate on both generation and ID; the mere presence of a file is not consent. An old acknowledgement can outlive its request.

## Request, acknowledge, commit

1. **Controller:** accumulate idle time from the first qualifying observation, not from a timestamp supplied by the workspace. Require enabled [sleep policy](/api/controller#settings), successful status through [L2](/contracts/routing), no queued wake, continuous fresh [presence](/contracts/presence), zero clients, no blockers and no execution due within 30 seconds. Reset on loss of eligibility. At or beyond timeout issue one live request and withdraw the direct route, retaining the status candidate. Publication of the two files and activation at the router are not atomic.
2. **Workspace:** for a live request in the current generation, admission to new work MUST close before inspecting activity. Recheck clients, work in progress, startup, core updates, interrupted admission and schedule. Accept only while still unexpired, idle and with no execution due within 30 seconds. When continuing the same claim the deadline MUST remain unchanged from the preceding check. Reject if interrupted, busy, restarting, newly imminent or changed. Publish the decision in `sleep-ack.json`. Repeating a rejected request under the same ID cannot turn it into an acceptance. If inspection fails, do not authorize exit. Reopen admission on rejection, cancellation or expiry unless separately restarting, even if an inspection is still outstanding at expiry.
3. **Controller:** keep checking eligibility while waiting. Ignore missing, unsafe, unreadable or mismatched acknowledgements. A matching report without literal acceptance or a valid deadline cancels the request. On valid acceptance **persist the acknowledged deadline first**, including removal for `null`. If it is now due, cancel instead of committing. Otherwise replace `phase` with `commit`, preserving the other three fields. Do not commit if persistence fails. Do not extend an expired request.
4. **Workspace:** a commit MUST match a live request that this generation accepted, including the original expiry. A commit alone cannot initiate shutdown. Recheck eligibility and the unchanged deadline. Exit gracefully only while the accepted commit still matches the input. A rejected final check can leave a published commit without an exit. The controller does not undo a live commit on a later negative acknowledgement; expiry allows recovery.
5. **Controller:** do not force-stop for idle sleep. On observed exit clear the claim and idle history, preserve the saved wake, and [start again](/contracts/provisioning) only for a valid trigger. Remove stale presence and acknowledgement files before start. [Revocation](/contracts/admission) is different and can force removal.

## Cancellation and restart

- Before commit, a qualifying fallback navigation, poll or upgrade MUST cancel the request and reset idle. The controller removes the input. An authenticated upgrade or root visit still reaching the gated workspace can interrupt its acceptance. A racing request may receive a transient failure and need to retry.
- After commit, a visit reaching the controller MUST queue a wake rather than rescind the commit. Wait for exit before starting another container. If a commit expires without exit, clear it, reevaluate the still-running workspace and recheck routing; never start a duplicate. If the workspace has already begun shutdown, expiry does not reverse it.
- On restart the controller MUST recover [saved deadlines](/contracts/persistence) and recognize existing claim files. There is no persisted idle interval: an uncommitted request cannot use pre-restart idle time to authorize a new commit. A live commit for a running workspace suppresses direct routing until exit or expiry. Clear stale claims on observed stop. In-memory visits are not durable; a retry can requeue one.
- Wake eligibility begins at `nextExecutionAt - 30`, including a deadline already past at recovery. A fresh `startup` report is not a schedule cancellation. Neither task execution nor its exact start time is guaranteed here.

## Compatibility scenarios

Use a ready workspace with a five-second idle timeout and no other wake trigger unless noted. For controller tests, a protocol peer can retain control of the report files and container exit. For workspace tests, the peer writes claims and observes reports and exit. Keep timestamps fresh except in the stale case.

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| SLEEP-01 | No clients, blockers or imminent work | Maintain fresh idle reports beyond timeout | No early request; then a live `request` for the reported generation, no direct route, no forced stop |
| SLEEP-02 | Idle interval started | Replace presence with a report aged 16 seconds, allow observation, restore fresh reports | No request at the old threshold; idle starts over |
| SLEEP-03 | Live request | Publish matching acknowledgement with `accepted: false` | Claim removed, no commit, container running; admission can resume |
| SLEEP-04 | Live request | Publish `accepted: true` first with wrong generation, then wrong ID | Neither commits nor cancels the matching request before expiry |
| SLEEP-05 | Request not committed | Send authenticated fallback WebSocket reconnect | Retryable `503`, request removed; after routing recovers the original container serves the user |
| SLEEP-06 | Commit visible, exit withheld | Reconnect through controller, then let workspace exit | No second start before exit; one subsequent start, then poll `204` after both probes |
| SLEEP-07 | Stopped workspace with persisted future wake, no visit | Restart controller after entering wake window | Workspace starts from saved deadline; no browser action needed |
| SLEEP-08 | Existing saved wake, launcher starting | Publish fresh `startup` report with `nextExecutionAt: null`, then authoritative idle report with `null` | First report preserves wake file; second removes it |
| SLEEP-09 | Live request | Acknowledge a non-imminent deadline different from the last public report | At commit publication wake file already contains acknowledged time; ID, generation and expiry unchanged |
| SLEEP-10 | Request with no acknowledgement | Let expiry pass, then send positive acknowledgement | Original claim cleared; late reply cannot commit or stop the container |
| SLEEP-11 | Live request | Acknowledge execution within 30 seconds | Deadline saved, claim cancelled, no exit |
| SLEEP-12 | Running workspace, no accepted request | Publish a commit alone or alter the expiry of an accepted request | Workspace does not exit; admission not held past expiry |
| SLEEP-13 | Accepted request, no commit yet | Change schedule or add a blocker before the final workspace check | Workspace does not shut down on the stale acceptance |
| SLEEP-14 | Controller published commit, workspace still running | Withhold exit beyond expiry and restore healthy status | Expired input disappears, direct route can recover without another container |
| SLEEP-15 | Valid request acknowledged by an idle workspace | Publish matching unexpired commit without changing activity | Workspace exits; no force removal, persistent files retained |
| SLEEP-16 | Workspace rejected an interrupted claim | Repeat the same request after work clears, then issue a new ID | Repeated ID remains rejected; new eligible request can be accepted |
| SLEEP-17 | Uncommitted request on disk for running workspace | Restart controller before timeout history can be reestablished | Old request removed, positive reply to old ID cannot cause exit |
| SLEEP-18 | Accepted commit visible; workspace peer delays exit | Restart controller before expiry | Direct route remains suppressed while commit is live; no duplicate container |
