---
title: Verified identity and ingress
description: Authenticate browser requests, convey one trusted UID and select the workspace or optional administration upstream.
---

Sign in as `123` and open `/`. Even if the client supplies `X-Forwarded-Email: 456`, the workspace router must receive the equivalent of:

```http
GET / HTTP/1.1
Host: dsh.example.com
X-Forwarded-Email: 123
```

This is the **private** request after authentication. Sending the same fields to the public address does not establish a session.

## Browser sign-in

Ingress MUST serve the configured HTTPS host and redirect ordinary HTTP traffic to HTTPS. Requests for another host MUST NOT select this deployment's workspace or administration upstream. Public clients and workspace code MUST NOT have a direct path to a listener that trusts the identity header.

For a protected browser navigation without a valid session, the authenticator MUST offer sign-in before forwarding to an application. A supplied identity header, a DSH cookie or a successful previous visit alone MUST NOT authorize a request. Apply authentication to WebSocket handshakes too.

With the reference Telegram login, `GET /oauth2/start?rd=/` redirects to the provider. The registered callback is `https://<PUBLIC_HOST>/oauth2/callback`. The authenticator MUST validate the OIDC response for the configured issuer and client, use the verified `id` claim as the UID and check [admission](/contracts/admission). On success it sets a secure session cookie and redirects back to the requested local destination. The login and callback requests themselves MUST NOT wake a workspace. A failed login MUST NOT establish a verified identity.

Another authenticator MAY use a different login flow. It MUST check admission and supply a stable [UID](/api/conventions#identify-users-consistently) for the same account on every authenticated browser request. It MUST NOT turn missing or invalid identities into valid ones by rewriting them. Preserve the [public origin and UID mapping](/contracts/persistence) across replacements. Session lifetime and cookie format are unspecified. A client may need to sign in again. Login revocation alone does not guarantee termination of an established connection.

## Private handoff

The reference ingress sends HTTP to `http://auth-proxy:4180`. Authentication forwards workspace requests to `http://workspace-router:8081` and opt-in administration requests to `http://admin:3000`. These are private destinations, not public redirect targets.

- The authenticator MUST discard client values of `IDENTITY_HEADER` (default `X-Forwarded-Email`) and supply exactly one verified UID on protected requests. The field name is configurable; the value is case-sensitive and is not an email address. The router, controller and optional browser admin MUST agree on the field. No other header or URL parameter selects the caller's UID.
- Ingress and authentication MUST preserve the public `Host`, the browser's `Origin` when present, method, query and body for the selected application. Forward the original path except for the opt-in rewrites below. Preserve cookies needed by the application, separate `Set-Cookie` fields, redirects, retry responses and bidirectional workspace WebSocket traffic. See [workspace HTTP](/contracts/workspace-http) for DSH session establishment.
- Send workspace traffic to the private router. It MUST use the verified UID for both a ready route and [fallback](/contracts/routing). The controller also sends trusted requests directly to the router with that header for readiness probes. A missing or malformed UID MUST NOT select or wake a workspace.
- The UID is not an [inference credential](/contracts/inference-auth) or an [Admin MCP credential](/contracts/admin-mcp). Admission, administrator authority and model access are separate decisions.

## Opt-in routes

The core deployment has no admin upstream or MCP sign-in exceptions. With the [administration overlay](/guides/administration), ingress MUST select the following destinations **before** workspace routing. A failure at the admin upstream MUST NOT fall through to a workspace.

| Public request | Destination and browser authentication |
| --- | --- |
| `/admin` and the `/admin/` subtree, except machine endpoints below | Send to [administration](/contracts/administration) with the verified UID. This includes browser authorization, consent and connection management. |
| Exact `/api/mcp`, discovery and the machine OAuth routes specified by [Admin MCP](/contracts/admin-mcp#addressing-and-discovery) | Send to the admin service without requiring browser sign-in. Preserve the method, query, body, bearer header, challenge and streaming response. Only the internal path may be rewritten. |
| Other application paths | Keep normal workspace authentication and routing. `/api/mcp/` does not match the exact MCP exception. |

See [networking](/architecture/networking) for trust boundaries and [the product overlay](/architecture/admin-mcp) for internal path rewrites. The MCP contract owns the endpoint set and authorization protocol.

## Compatibility scenarios

Use a recording HTTP peer at the private handoff when checking headers. For end-to-end cases use distinguishable workspaces and observe requests or Engine resources as in the [scenario conventions](/contracts/overview).

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| IDENTITY-01 | Public host configured | Request `/` over HTTP, then request HTTPS with a different `Host` | First response redirects to HTTPS; the other host reaches neither application |
| IDENTITY-02 | No session; `123` admitted | Navigate to `/` with the identity header set to `123` | Browser gets sign-in; no workspace request or container for `123` |
| IDENTITY-03 | Reference login; `123` admitted | Start login with `rd=/` and complete the provider callback as `123` | Provider redirect, then a secure session cookie and return to `/`; following the redirect delivers UID `123` |
| IDENTITY-04 | Fresh browser; valid registry contains only `123` | Complete sign-in as `456`, then visit `/` | No authenticated workspace request or wake for either user |
| IDENTITY-05 | Session for `123`; both UIDs admitted | Send `GET /?uid=456` with client identity `456`; repeat with `X-Verified-ID` configured end to end and both client headers set to `456` | The configured field has the single value `123` in both requests; the public host and query survive |
| IDENTITY-06 | Ready workspace and valid browser and DSH sessions for `123` | Upgrade `/api/remote.mux` and exchange an event request and reply; repeat without the browser login session | First exchange reaches `123` in both directions; the second does not reach DSH |
| IDENTITY-07 | Core only; no session | Request `/admin/` and `/api/mcp` | Neither path provides a public admin or machine endpoint |
| IDENTITY-08 | Overlay enabled; `123` administrator, `456` an admitted member | As `456`, request `/admin/` with client identity `123` | Admin denies access; neither workspace receives the request |
| IDENTITY-09 | Overlay enabled; no session or bearer token | GET `/api/mcp`, then `/api/mcp/` and a browser authorization URL | Only the exact machine path reaches admin without login and returns the MCP challenge; the other two remain protected |
| IDENTITY-10 | Overlay active, admin stopped, `123` signed in | Open `/admin/`, then `/` | Admin request fails without a workspace wake; ordinary workspace navigation still works |
| IDENTITY-11 | Authenticated `123`; recording workspace peer ready | POST a body to `/example?item=1` with the public `Origin`; have the peer return a redirect with two cookies | Peer receives the method, public host, origin, path, query, body and UID; client receives the redirect and both cookies separately |
| IDENTITY-12 | Reference login; fresh browser; admitted `123` | Start login, have the provider reject the code exchange, then start a fresh successful login | Failed callback establishes no session and sends no request to the router; the new login reaches `123` |
