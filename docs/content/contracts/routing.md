---
title: Routing, wake and readiness
description: Publish a complete router snapshot, handle cold visits and verify a UID route from the client's side of the router.
---

A browser requests `/` for `123`. While no direct route exists, the controller returns a waiting page. That page polls `GET /_cloud-dsh/wake`. A `204` tells it to reload the original URL; it is not the workspace response itself.

## Published routes

The controller is the sole writer of `/routes/workspaces.yml`. The private router (L2) MUST consume complete replacements from the read-only `/routes` directory, including removals. Publish atomically by same-directory rename; do not serve temporary files. Publish fallback and wake even with no known users. Startup replaces stale routes before rebuilding candidates. File replacement and router activation are separate events; no reload latency or cross-request atomicity is guaranteed.

The shared format is a Traefik v3 dynamic HTTP configuration: a YAML mapping (the controller emits JSON). `http.routers` and `http.services` map local string names to the objects below. Service references MUST resolve in the snapshot. Example with one direct workspace for project `test`:

```yaml
http:
  routers:
    wake:
      entryPoints: [workspaces]
      rule: 'Path(`/_cloud-dsh/wake`)'
      priority: 4
      service: controller
    u123-status:
      entryPoints: [workspaces]
      rule: 'Header(`X-Forwarded-Email`, `123`) && Path(`/_cloud-dsh/status`)'
      priority: 3
      service: u123
    u123:
      entryPoints: [workspaces]
      rule: 'Header(`X-Forwarded-Email`, `123`)'
      priority: 2
      service: u123
    fallback:
      entryPoints: [workspaces]
      rule: 'PathPrefix(`/`)'
      priority: 1
      service: controller
  services:
    controller:
      loadBalancer:
        servers: [{url: 'http://controller:8080'}]
    u123:
      loadBalancer:
        servers: [{url: 'http://dsh-76734be06e3eaa967fa82746bac47e9621f291a5:3080'}]
```

Higher priority wins. Router and service names are local, not identity. The reference publisher uses the [workspace DNS name](/contracts/docker) for its workspace service and direct router, appending `-status` for the status router. Substitute the configured controller URL, [verified header](/contracts/identity) and exact UID. Forward the original host, path, query, method, cookies, body and upgrades to the selected peer. Do not select a user from a URL or query parameter. A candidate has the status rule even without a direct rule. There is deliberately **no dedicated route** for `/_cloud-dsh/route-ready`.

## Controller fallback HTTP

At the private controller listener (default `http://controller:8080`), apply these cases **in order** to the parsed path without query. All listed responses MUST carry `Cache-Control: no-store`; `503` includes `Retry-After: 1`. Except for HTML, the controller returns no payload.

| Condition | Response | Effect |
| --- | --- | --- |
| `/healthz` | `200` | HTTP liveness only; no identity check. A direct UID route can bypass this listener. |
| Missing or invalid verified UID | `403` | No wake |
| Registry unavailable or UID absent | `503` or `403` respectively | [Admission rules](/contracts/admission) |
| Not `GET`, or fallback path `/_cloud-dsh/status` or `/_cloud-dsh/route-ready` | `503` | No wake, even with HTML or upgrade headers |
| `/_cloud-dsh/wake` with completed readiness and no committed sleep | `204` | Cancel pending idle countdown or request |
| Other wake poll or `Upgrade: websocket` (case-insensitive value) | `503` | Queue wake; client can retry |
| `Sec-Fetch-Mode: navigate` or `Accept` containing the literal `text/html` | `200`, `Content-Type: text/html; charset=utf-8` | Queue wake, serve waiting page |
| Other requests, such as a cold asset fetch | `503` | No wake |

Qualifying visits, upgrades and polls MUST interrupt uncommitted sleep. A committed shutdown queues a wake instead. Concurrent requests coalesce per UID; no replay of the original request body or WebSocket handshake. The waiting page MUST poll without a cached result, reload the original location after `204` and stop with access denied on `403`. The supplied page also reloads on a followed redirect and retries other responses or fetch failures after one second. A custom page can change presentation.

## Readiness through L2

1. Publish a candidate once the workspace has started or is running with its network. Send `GET /_cloud-dsh/status` to L2 (default `http://workspace-router:8081`) with the configured identity header, e.g. `X-Forwarded-Email: 123`. Require HTTP `200`; do not follow redirects or infer readiness from the body.
2. With successful status and no pending or committed sleep, publish the direct UID rule. Otherwise withdraw it and clear wake readiness. The candidate status rule remains available for a running candidate.
3. Send `GET /_cloud-dsh/route-ready` through L2 with the same header. Only a `200` through this ordinary route completes the queued wake. Failure clears wake readiness but **does not by itself withdraw the direct rule**. A candidate can be directly reachable before a poll returns `204`.
4. Retry probes during reconciliation. Treat timeout, network failure, redirects and non-`200` responses as failures. The reference probe timeout is two seconds per request, not an end-to-end wake deadline. Readiness is the last observed result, not a promise the next request will succeed. See [launcher responses](/contracts/workspace-http).

On loss of a container or admission, remove its candidate and direct routes. A failed publication or unavailable router can leave a previously loaded snapshot active; there is no transactional route acknowledgement. Reconcile again after recovery. No fallback may direct traffic to another UID.

## Compatibility scenarios

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| ROUTE-01 | Cold admitted user | Send concurrent navigation and WebSocket upgrade | HTML `200` and retryable `503`; only one workspace starts |
| ROUTE-02 | Cold user without permanent policy | Send asset GET, POST, and HTML GETs to both probe paths | Each returns `503` with retry header; no workspace created |
| ROUTE-03 | Candidate responds `503` to status | Issue a poll, then make status `200` but route-ready `503` | First no direct route, then direct route present; polls still `503` |
| ROUTE-04 | Both probes return `200` | Poll, then navigate and upgrade | Poll `204`; other traffic reaches that workspace, not the waiting page |
| ROUTE-05 | Ready, running container | Return a redirect on status, then restore `200` on both probes | Direct route withdrawn and restored; same container remains |
| ROUTE-06 | Ready users `123` and `456` | Replace snapshot without `123` routes | After reload `123` reaches fallback; `456` still goes direct; wake always reaches controller |
| ROUTE-07 | Active waiting page | Return retryable failures then `403` | Retry stops and denial is visible; no automatic navigation into DSH |
