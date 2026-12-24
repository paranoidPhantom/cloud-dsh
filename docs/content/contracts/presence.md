---
title: Presence and scheduled work
description: Report clients, activity and the next execution without granting a workspace control over policy or another user.
---

For user `123`, the workspace writes `/run/cloud-dsh/presence.json`. The controller reads the same file at `/runtime/123/reports/presence.json`. For example, at Unix second `1800000000` a disconnected user with an open terminal and a future task can report:

```json
{"generation":"g1","timestamp":1800000000,"clients":0,"blockers":["open-terminal"],"nextExecutionAt":1800000600}
```

## Report envelope

All fields are required. The producer MUST publish complete UTF-8 JSON objects atomically by renaming into the [reports directory](/contracts/provisioning). The controller MUST derive identity from the mount, never from a report. Accept only complete regular files of at most 65,536 bytes. Never follow symlinks or wait for a pipe. These rules also apply to [sleep acknowledgements](/contracts/sleep). Ignore extra properties; malformed, unreadable or incomplete data cannot authorize sleep.

| Field | Type and semantics |
| --- | --- |
| `generation` | Nonempty string, opaque and stable for one core lifetime. Change on restart, including replacement within a container. |
| `timestamp` | Nonnegative safe integer, Unix seconds. At observation `now`, valid only when `now - 15 <= timestamp <= now`. |
| `clients` | Nonnegative safe integer. Count connected authenticated DSH remote clients, including hidden tabs, not HTTP requests. |
| `blockers` | Array of strings. Any element prevents idle sleep. `startup` also prevents replacing the saved deadline. Unknown strings are not safe to ignore. |
| `nextExecutionAt` | Nonnegative safe integer Unix seconds for the earliest active scheduled execution, or `null` for none. A startup placeholder is not authoritative. |

Publish on observed changes and maintain a five-second heartbeat under normal operation. This is the producer's cadence, not a transport deadline. A consumer MUST tolerate repeated readings of a still-fresh report. Comparisons use whole seconds. A missing, invalid, future or stale report MUST reset idle and cancel an outstanding uncommitted request. A changed generation, backwards timestamp or gap **greater than** 15 seconds between accepted timestamps also resets continuity; the new valid observation can begin a fresh interval. A live commit is handled separately by [sleep negotiation](/contracts/sleep).

## Activity and schedule

The workspace MUST block sleep during startup, essential compilation or core restart, active work and reconnect handling. Report connected `/api/remote.mux` peers separately from blockers. The controller does not need to understand each reason. Reference values help construct fixtures:

| Report value | Observation |
| --- | --- |
| `startup` | Launcher starting or DSH not yet application-ready |
| `running-turn`, `queued-input` | Running agent; next-turn messages or next-step user input |
| `active-job`, `open-terminal` | Running or stopping job; running terminal, including an idle shell |
| `active-request`, `reconnecting` | Work admitted through the request gate; interrupted sleep claim |
| `compiling`, `restarting` | Core build or restart in progress. A staged offer alone is not a blocker. |

DSH owns recurrence, task execution and missed occurrences. Convert the earliest active scheduled time to whole seconds by rounding down. The controller MUST update the saved deadline from a valid non-startup report **even if** another blocker, a client, failed readiness or permanent policy prevents sleeping. A `null` then clears the deadline. Startup reports preserve it regardless of value. No fresh report is safer than reporting `null` on a failed schedule read. In the current workspace a missing schedule service is treated as an empty list; an exception during inspection instead interrupts public reporting. These cases are not interchangeable.

For a stopped workspace a saved deadline at or before `now + 30` triggers a wake attempt. For a running one the same condition prevents sleep, including overdue times until a new observation advances or clears the deadline. The controller does not consume a deadline by starting a container. See [persistence](/contracts/persistence) for the file format.

## Compatibility scenarios

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| PRESENCE-01 | Ready user with a connected remote client | Hide tab, open a terminal, disconnect client | Client remains counted while connected; after disconnect `clients` falls but the terminal still blocks sleep |
| PRESENCE-02 | Idle interval partly elapsed | Supply a new generation or a timestamp gap over 15 seconds | No claim at the original threshold; a full new idle interval is needed |
| PRESENCE-03 | Saved future deadline | Substitute malformed JSON, oversized file, symlink, pipe, negative count or future timestamp | No sleep or deadline deletion; other users still progress |
| PRESENCE-04 | Client connected or permanent policy set | Report a future deadline, then a valid non-startup `null` | Wake file appears then disappears without stopping the workspace |
| PRESENCE-05 | Fresh zero-client reports | Supply an unfamiliar blocker beyond timeout, then remove it | No request until a complete idle interval without that blocker |
| PRESENCE-06 | Connected workspace with a scheduled task | Move the earliest occurrence later, then remove the last occurrence | Report and saved deadline track the new time, then report `null` and no wake file |
