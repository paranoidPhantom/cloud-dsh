---
title: Admin MCP architecture
description: Follow a request through ingress, bearer verification and the shared writer, and check authorization state across replacement.
---

Follow `list_users` from an authorized client. A POST to `/api/mcp` arrives at the private product as `/admin/api/mcp/`. The resource handler checks the bearer with the local OAuth service. The tool handler checks read permission and live administrator status, then returns the same membership revision as the browser API. Neither the browser's login cookie nor a workspace token authenticates that POST.

## Ingress and private handoff

`_product/proxy.compose.yml` adds the exceptions defined by the [MCP contract](/contracts/admin-mcp#addressing-and-discovery) to the [auth proxy](/architecture/networking). It rewrites both protected-resource metadata paths to `/admin/api/mcp/resource-metadata/` and issuer discovery to `/admin/oauth/server-metadata/`. It adds a trailing slash internally for the OAuth routes. Keeping the public resource exact avoids a framework redirect on the streaming POST. The admin service advertises `ADMIN_ORIGIN`, never a container address.

`_product/instrumentation.ts` starts the OAuth server at `127.0.0.1:3100` alongside the standalone web server when `MCP_OAUTH_DATABASE` is configured. The two listeners are private. `_product/lib/oauth/bridge.ts` forwards method, query, body, authorization, content type and origin. It adds identity and cookies only for browser routes and returns redirects to the caller rather than following them. The OAuth service sets the host and HTTPS scheme from the configured origin. `/internal/verify` and `/internal/connections` are loopback-only calls, not client interfaces.

## Two authenticators, one writer

The authorization browser flow relies on the existing verified Telegram login. The auth proxy retains the login secret and browser signing key. `_product/lib/oauth/server.ts` configures `oidc-provider` with a separate consent interaction, signed Secure, HttpOnly, SameSite=Lax cookies (`mcp_session`, `mcp_interaction`, `mcp_resume`) and a UID/interaction-bound CSRF value. Client-controlled fetches are disabled; registration supplies callback metadata directly.

The pinned provider issues registration access tokens by default. The product's OAuth route allowlist and private listener only handle the registration POST, not the provider's client-specific GET. See the [registration response caveat](/contracts/admin-mcp#register-and-authorize).

`_product/lib/oauth/browser-pages.ts` loads `consent.html` and `error.html` from `ADMIN_BROWSER_TEMPLATES`. It removes unrequested scope blocks, escapes dynamic values and computes the CSP hash over the embedded stylesheet. Machine responses and callback redirects bypass this rendering. Missing or invalid templates can prevent consent; check the generated directory when diagnosing a browser-only failure.

For resource calls, `_product/app/api/mcp/route.ts` checks Origin and bearer syntax, then requests token verification. The local service resolves the opaque access token and grant and checks audience, client and account. The route validates the reply and checks the live administrator. `_product/lib/mcp/tools.ts` uses a stateless Streamable HTTP handler, checks each tool's scope and repeats the UID check before calling the [same writer as the panel](/architecture/admin-panel). SSE lasts for an exchange. Durable delegation lives in the authorization store, not in the transport.

## State and verification

`_product/lib/oauth/store.ts` implements the SQLite adapter outside the config tree. It indexes opaque credentials by digest, conditionally marks one-use records consumed, deletes selected connections and their credentials in one transaction, and prunes expired rows every minute. Reads enforce expiry even before pruning. The [import format](/contracts/admin-mcp#replacement-and-persisted-format) describes the on-disk keys and grant relationships. Recreating the service with a fresh project volume loses the existing authorizations.

`_product/lib/oauth/server.test.ts` uses a local listener, fixture identity and registry. It checks discovery, callback matching, consent and browser headers, PKCE, replay, refresh rotation, transfer, revocation and reopening the same database. `_product/lib/mcp/tools.test.ts` exercises both revisions, SSE, the tool inventory, scopes, redaction and conflicts with a supplied authorization context. These tests bypass the deployed bearer-to-tool path. `_product/compose.test.ts` checks rendered routing, not live SSE or cookies. Reopening the same store is not a migration test.

## Replacement checklist

- Use the [contract map](/contracts/overview). Preserve [ingress and browser identity](/contracts/identity), the [live administrator check](/contracts/admission) and isolation from [workspace routing](/contracts/routing). Verify the [overlay](/guides/administration) on a disposable [deployment](/guides/deployment).
- Provide [OAuth, connections, transport and all tools](/contracts/admin-mcp). Keep machine and browser credentials separate. Verify both revisions, challenges, redirects, SSE and denial through public HTTPS.
- Keep [administration operations](/contracts/administration) consistent across clients, including [workspace policy](/contracts/configuration), [inference](/contracts/inference), [usage](/contracts/usage), redaction and conflicts.
- Check [persistence](/contracts/persistence) with existing clients and grants. Preserve or import the [authorization store](/contracts/admin-mcp#replacement-and-persisted-format) before accepting traffic. Exercise both live and revoked credentials, original expiry, replay detection, rotation and connection removal after cutover.
- Before claiming compatibility with ChatGPT, Claude web or OpenCode, verify real Telegram sign-in, linking, listing, calling and reconnecting from each client.
