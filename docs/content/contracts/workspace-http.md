---
title: Workspace HTTP and WebSocket
description: Open DSH through a private workspace listener, establish a browser session and approve a core update.
---

Open `https://dsh.example.com/` as an admitted user. After [sign-in](/contracts/identity) and any [cold-start page](/contracts/routing), the browser receives a DSH cookie, loads `/` again and connects to `/api/remote.mux`. It needs neither a launch URL nor access to another port.

This contract starts at the private HTTP listener on `3080` supplied by [provisioning](/contracts/provisioning). The caller has already selected the workspace. **A client that can reach this listener with the public Host can start a DSH owner session.** The workspace MUST NOT be a public alternative to sign-in. The examples assume the shipped DSH `0.3.0-rc.4` web profile.

## Readiness and status

`GET /_cloud-dsh/status` and `GET /_cloud-dsh/route-ready` MUST return the same kind of uncached JSON, including for an internal Host without a DSH cookie. The [router](/contracts/routing#readiness-through-l2) gives them different reachability. Example while serving an existing core:

```json
{"generation":"g1","ready":true,"status":"staged","blockers":["open-terminal"]}
```

| Field | Meaning |
| --- | --- |
| `generation` | Opaque nonempty string. Stable for a serving core and equal to its [presence generation](/contracts/presence). A replacement gets a new value. Startup may have a provisional value. |
| `ready` | Boolean. `true` with HTTP `200` once the current core has supplied its browser launch credential; `false` with `503` before that and after readiness is withdrawn. |
| `status` | Update state: `ready` (no pending optimization), `compiling` (including discovery), `staged`, `failed` or `restarting`. Independent of `ready`. |
| `blockers` | Array of diagnostic strings. May include `startup`, work reasons or `imminent schedule`. Not a client count or an authoritative idle decision. |

Both responses MUST use `Cache-Control: no-store` and omit credentials, plugin names and restart keys. A `200` does not guarantee that admission is open or that every plugin loaded. A stopped workspace may instead get the controller's fallback response.

## Launcher and DSH peer

When replacing only the launcher or its DSH peer, the inner HTTP and WebSocket listener is `127.0.0.1:3081`. The launcher starts the web profile with the public origin, trusted host and per-core [generation](/contracts/presence). The current child announces readiness on stdout or stderr with a line of the form `dsh web: https://dsh.example.com/?token=<token>`. Substitute the exact configured origin and a nonempty token of ASCII letters, digits, `_` and `-`. Ignore surrounding whitespace and terminal controls. Output from an obsolete or stopping child cannot make a new generation ready. Never expose the announcement to clients. The private retry below uses `GET /?token=<token>` at the inner listener with the original public Host.

This is an interface for replacing one of those two peers, not a requirement to split a replacement workspace image into two processes. The controller and browser observe the outer listener, mounted files and container lifecycle only.

## Browser session and forwarding

For all requests except the two probe paths, apply these rules in order:

1. Without readiness, return `503`, `Cache-Control: no-store`, `Retry-After: 2` and `Workspace starting` for ordinary requests, including upgrade attempts. Do not replay them on the new core.
2. Require `Host` to equal the host of `DSH_PUBLIC_URL`, including a nondefault port. On mismatch return `403`. Use the public **origin** for browser URLs. The workspace is mounted at `/`.
3. Forward the method, path, query, body and application headers, including `Host`, `Origin` when present and cookies. Preserve DSH response status, headers, separate cookies and streamed body. Do not follow upstream redirects. A failed HTTP connection to the core returns `503` (`Workspace unavailable`). DSH still applies its own [source and credential checks](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/client/connection/README.md). In particular, rc.4 refuses a mismatched Origin authority or `Sec-Fetch-Site: cross-site` on the protected index with `403`.
4. **Only** for an unqueried `GET /` that returns `401`, retry privately with the current launch token. A `302` or `303` exchange becomes `200` HTML with `Cache-Control: no-store`, `Referrer-Policy: no-referrer` and a same-origin navigation to `/`. Preserve every `Set-Cookie`, adding `Secure` if missing for HTTPS. Any other exchange status returns `503` (`Workspace sign-in failed`). Never put the launch token in browser navigation, responses or relayed logs.

The [pinned token provider](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/host/authentication-token/README.md) normally returns `303` to `./`. Its signed, authority-bound browser cookie has `Path=/`, `HttpOnly`, `SameSite=Strict` and a default 30-day lifetime. The intermediate page lets the browser send a Strict cookie on the next navigation. A valid cookie MUST remain usable with the same authority and retained signing state across core replacement. A missing or expired cookie on a protected API request does **not** trigger the root exchange. The separate outer login remains necessary.

## WebSocket compatibility

The browser MUST be able to use DSH's ordinary HTTP API and the [Gateway's multiplexed streams](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/api/gateway/README.md) together. Preserve the upgrade path and query, public Host, Origin and cookies. Relay text and binary messages in order in each direction without translating DSH frames. A closed side MUST release the other side. A browser-side upgrade can succeed before DSH refuses the peer. Socket open alone is not proof of admission. Exact close codes, negotiated compression and buffering limits are unspecified.

For example, after upgrading `wss://dsh.example.com/api/remote.mux`, send this text message:

```json
{"type":"open","streamId":"ci","endpoint":"$events","payload":{"args":{}}}
```

Expect an item containing:

```json
{"type":"item","streamId":"ci","value":{"type":"ready"}}
```

When admission closes for [sleep](/contracts/sleep) or restart, new work MUST NOT enter the closed core. Ordinary HTTP reaching the closed gate receives `503` with `Retry-After: 2`; upgrades can close without a usable stream. Reconnect with a new socket and reopen streams. There is no replay guarantee for interrupted calls.

## Owner updates

These exact routes require DSH authentication. With normal admission, a trusted request without credentials receives `401`; an authenticated non-owner or a wrong method receives `403`. DSH can refuse the source first. A closed gate can return `503` before either handler runs.

`GET /_cloud-dsh/update` returns `200`, `Content-Type: application/json`, `Cache-Control: no-store`. Example:

```json
{"status":"staged","key":"offer-1","names":["example-plugin"],"deferred":true}
```

`status` has the probe vocabulary. `names` is an array of plugin labels, possibly empty. `deferred` is a boolean indicating a plugin change reported as requiring restart for activation. A staged update MUST have a nonempty opaque `key` unique to that offer. It may still be visible during `restarting`; it is absent when there is no offer or restart. The client MUST NOT infer approval from names, a generation, a previous key or matching package contents.

To approve the displayed offer, send the owner's cookie with this request (no body required):

```http
POST /_cloud-dsh/restart HTTP/1.1
Host: dsh.example.com
Origin: https://dsh.example.com
X-DSH-Update: offer-1
```

| Condition at the handler, in order | Response |
| --- | --- |
| Wrong method, principal other than owner, absent Origin or Origin not exactly the public origin | `403` |
| Not staged, missing or different key, or admission closed by the time of the check | `409` |
| Matching live offer | `202` with no body; approval recorded, completion **not** guaranteed |

The owner may interrupt active work. A newer observed change MUST invalidate the old offer, even if it later produces the same plugin set. Idle time, dismissal and successful compilation are not approval. Repeated submissions while still staged can receive `202` for the same operation. An approved replacement MUST withdraw readiness before stopping the old core, use only one core at a time against the home and serve the replacement on the same listener. A normal stop and wake can use an already prepared update without first restarting the running core.

The authenticated page implements [runtime notices](/api/workspace#built-in-runtime-notices). It MUST ignore unavailable probes, use owner details only for the corresponding update state and reload on a changed serving generation. Rejected approval must not be presented as a completed restart.

## Web profile continuity

Apply the [persistence contract](/contracts/persistence) to the whole DSH home, not just the user's working directory. A replacement MUST open a populated rc.4 `web` profile at `/dsh-home/profiles/web/`. Preserve the ordered `dsh.profile.bundles` list and dependencies in `package.json`, installed packages and local links, package-manager files, compatibility exemptions and both [editable Cordis layers](/api/cordis#which-setting-wins). A disabled bundle can still be installed. Existing session data, scheduled tasks and local credentials belong to the same home. See the [pinned home layout](/architecture/workspace-image#persistent-dsh-home).

With a new home, the [starter policy](/contracts/provisioning#startup-and-return) and shipped web defaults apply. Apply [administrative inputs](/contracts/configuration) as inherited layers, including during plugin changes. An optimization failure MUST NOT reset the profile or stop an otherwise running workspace. This does not guarantee that DSH can start from an invalid profile, recover unsaved work or restore running terminals.

## Compatibility scenarios

Use the [scenario conventions](/contracts/overview#running-a-scenario-from-outside). Test listener responses directly on the private network, with the public Host except where specified. For browser tests also exercise the authenticated route. Use the pinned web profile for the `$events` and persistence checks. The two rows marked **launcher only** exercise the narrower launcher's DSH boundary, not a requirement to split a replacement workspace into two processes. For those rows, a standalone peer can announce `dsh web: https://dsh.example.com/?token=<token>` and serve HTTP and WebSocket responses on the configured inner listener.

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| WEB-01 | Listener up, launch credential withheld | GET both probes with an internal Host and `/` with the public Host; then let DSH start | Both probes give uncached `503`, `ready: false`; `/` gives `503` with retry `2`. Both probes then give `200` with the same serving generation |
| WEB-02 | Ready, HTTPS, no DSH cookie | Open `/` and follow the page navigation | Uncached HTML sets a Secure, HttpOnly, Strict cookie and no-referrer policy; second GET loads DSH. Neither response nor browser URL contains the launch token |
| WEB-03 | Ready, trusted source, no cookie | GET `/?view=test` and `/_cloud-dsh/update`, then open `/` | First two return `401` without sign-in; clean root starts a session |
| WEB-04 | Ready | Request `/` and a mux upgrade with a different Host; repeat status with that Host | Ordinary requests get `403`; probe still gives `200` |
| WEB-05 | **Launcher only:** peer returns `401` on clean root | Make exchange return `403`, then `302` with two cookies | First visit gives `503`; next returns HTML preserving both cookies, adding `Secure` only where missing for HTTPS |
| WEB-06 | Ready authenticated browser | Open `$events`, close and reconnect with the same cookie | Each socket receives a matching ready item; a socket without DSH credentials cannot obtain one |
| WEB-07 | **Launcher only:** recording peer accepting HTTP and upgrades | POST bytes with a query and arrange a redirect; exchange text and binary messages over a socket, then close peer | Peer sees method, query, bytes, Host, Origin and cookie; redirect reaches caller unchanged; messages retain type, order and content; browser socket closes |
| WEB-08 | Staged update, authenticated owner and non-owner | GET both probes and update details as each; try POST on update | Probes omit names and key. Only owner GET returns uncached details; non-owner and wrong method get `403` |
| WEB-09 | Staged update, admission open | POST restart as non-owner, with no Origin, with another Origin, then as same-origin owner without the key or with a stale one | First three give `403`, remaining attempts `409`; same generation and offer still serve |
| WEB-10 | Owner has a current key and an open mux | Approve with exact Origin and key; wait for replacement; reuse old key | `202`, old socket closes, new serving generation on same listener, page reloads and `$events` works with retained cookie; old key gives `409` |
| WEB-11 | Ready, no DSH cookie | GET `/` with `Sec-Fetch-Site: cross-site`, then navigate from the same origin | First `403` passes through without a DSH cookie; trusted navigation starts the normal exchange |

## Core compatibility scenarios

Use supported plugins with observable effects, distinct package versions and a working web profile. Observe DSH, status, owner details, persistent files and container lifecycle. The [reference compiler and cache](/architecture/compilation) are not part of the test interface.

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| CORE-01 | Fresh workspace with no starters | Enable Terminal, open and close a shell, disable and re-enable Terminal | Terminal follows selection and works again on the same generation without a restart offer |
| CORE-02 | Owner in two tabs, installable plugin needing optimization | Install it, wait for a staged offer and select **Later** in one tab | No prompt during compilation; other tab retains the offer. Original generation continues serving |
| CORE-03 | Staged offer A | Change the plugin selection, wait for the change, then recreate the original selection and stage it again | New key differs; A gives `409` and cannot restart the workspace |
| CORE-04 | Working workspace with a plugin change whose build fails | Wait for `failed`, check an unrelated DSH feature, then correct the plugin | Diagnostic can be dismissed; original generation still works. Corrected change can proceed without approving a failed build |
| CORE-05 | Staged change, no other sleep blockers | Dismiss, disconnect, let normal sleep complete, then wake | Offer alone does not prevent sleep; compatible change is available on wake without prior approval |
| CORE-06 | Installed user bundle, saved setting, session and future scheduled task | Stop, discard disposable cache, restart with the same home | Bundle selection, setting, session history and scheduled task remain available; a new generation serves DSH |
| CORE-07 | Running with an ordinary removable starter | Inspect installed and optional lists; attempt to disable and remove `cloud-dsh-host`; remove starter | No manageable host entry. Both host operations fail, presence continues and starter removal succeeds |
| CORE-08 | Experimental Inspector unselected | Try enabling its bundle, then reopen Plugins | Compatibility error, selection unchanged, current generation still serves |
| CORE-09 | Staged update for a changed plugin that could not activate live | Check the notice, approve, then exercise the plugin | Notice distinguishes pending activation and warns about interruption; replacement exposes the new behavior |
| CORE-10 | A local plugin with observable version A has a staged offer | Replace its linked source with version B before approval, then submit A's key | A is withdrawn or rejected. The original generation still serves, and the next offer has a different key |
| CORE-11 | A working profile with distinct global, scoped, profile and home defaults for one row | Start, remove the home override, then the profile override, reopening the workspace after each change | DSH shows the home value, then profile value, then scoped value. No operator defaults appear in the editable patch |
| CORE-12 | Selected custom bundle and an unrelated disabled installed bundle | Remove the selected bundle, start again, then re-enable the disabled one | Removed bundle stays absent; the other can be enabled without reinstalling |
