---
title: Admin MCP and OAuth
description: Discover the protected resource, authorize a public client, use the administration tools and migrate existing grants and tokens.
---

Send `POST https://dsh.example.com/api/mcp` without credentials. Expect `401` and a Bearer challenge, not a redirect to sign-in. Follow `resource_metadata` to find the authorization server. See [connect a client](/api/admin-mcp) for an operator example and [contract conventions](/contracts/overview) for the test fixture.

## Addressing and discovery

Let `O` be the canonical HTTPS origin in `ADMIN_ORIGIN`, without a trailing slash, and `R` be `O` followed by `/api/mcp`. The issuer is `O`; the only resource and access-token audience is `R`. Never derive either from untrusted forwarding headers. The ordered scope list `S` is `admin:read`, `admin:users`, `admin:inference`. OAuth scope strings join values with one space.

The following paths MUST bypass browser sign-in when the overlay is enabled. Preserve methods, query strings, bodies, Origin, authorization and MCP headers, challenges and SSE through [ingress](/contracts/identity). The four `/admin/oauth/` machine paths also accept a final slash. The MCP resource and discovery paths match exactly.

| Public path | Method | Success |
| --- | --- | --- |
| `/api/mcp` | POST | Authenticated [Streamable HTTP](#transport) |
| `/.well-known/oauth-protected-resource/api/mcp` and `/.well-known/oauth-protected-resource` | GET | `200` JSON: `resource` = R, `authorization_servers` = `[O]`, `bearer_methods_supported` = `["header"]`, `scopes_supported` = S |
| `/.well-known/oauth-authorization-server` | GET | `200` JSON as below |
| `/admin/oauth/register` | POST | Public client registration |
| `/admin/oauth/token` | POST | Code exchange or refresh |
| `/admin/oauth/revoke` | POST | Token revocation |
| `/admin/oauth/jwks` | GET | `200` public JSON Web Key Set (`keys` array); no private key material |

Authorization server metadata MUST include these fields. Endpoint values are absolute URLs formed by prefixing `O` to each path.

| Field | Value |
| --- | --- |
| `issuer` | O |
| `authorization_endpoint`, `token_endpoint` | `/admin/oauth/authorize`, `/admin/oauth/token` respectively |
| `registration_endpoint`, `revocation_endpoint` | `/admin/oauth/register`, `/admin/oauth/revoke` respectively |
| `authorization_response_iss_parameter_supported` | `true` |
| `response_types_supported`, `response_modes_supported` | `["code"]`, `["query"]` respectively |
| `grant_types_supported` | `["authorization_code","refresh_token"]` |
| `token_endpoint_auth_methods_supported`, `code_challenge_methods_supported` | `["none"]`, `["S256"]` respectively |
| `scopes_supported` | S |

Do not advertise client ID metadata documents or fetch client-controlled URLs. Browser authorization, consent, the [panel](/contracts/administration) and connection management MUST remain behind login. Internal verification and connection handlers are not public endpoints. With OAuth disabled (`MCP_OAUTH_DATABASE` unset), the resource, discovery, OAuth endpoints and connections are unavailable (`404` at the product), not a fallback to browser credentials.

## Register and authorize

1. POST `application/json` to the registration endpoint (RFC 7591). Example:

   ```json
   {
     "client_name": "Example reader",
     "application_type": "web",
     "redirect_uris": ["https://client.example.com/callback"],
     "response_types": ["code"],
     "grant_types": ["authorization_code", "refresh_token"],
     "token_endpoint_auth_method": "none",
     "scope": "admin:read"
   }
   ```

   `redirect_uris` is required: 1–10 absolute URLs, each at most 2,048 characters, without user information or fragments. Use HTTPS. HTTP is allowed only on `localhost`, `127.0.0.1` or `[::1]`. Native clients cannot register loopback HTTPS. No custom schemes or `sector_identifier_uri`. `client_name` is self-reported; `scope` is optional and does not grant access. Defaults are web, code, both grant types and no client authentication. A client can omit refresh from `grant_types`.

   Return `201` JSON with assigned string `client_id`, `client_id_issued_at` in Unix seconds and accepted metadata. Store the ID; no client secret is needed. Invalid metadata gives `400` with `invalid_client_metadata` or `invalid_redirect_uri`. The reference service counts attempts across clients and returns `429 {"error":"temporarily_unavailable"}` after 60 in a 60-second window.

   **Registration response caveat:** the reference provider also emits `registration_access_token` and `registration_client_uri`. The product does not route the advertised registration read URL. Clients cannot rely on that URL to retrieve metadata. Keep the registration token private; it grants no tool access. Whether to expose a registration read endpoint or omit these response fields is unresolved.

2. Navigate the browser to `GET /admin/oauth/authorize` with URL-encoded `client_id`, `response_type=code`, `redirect_uri`, `resource=R`, space-separated `scope`, opaque client `state`, `code_challenge_method=S256` and `code_challenge` (unpadded base64url of SHA-256 of the ASCII RFC 7636 verifier). Keep the verifier in the client. The resource defaults to R. Match the registered URI exactly; only the port may vary for native HTTP loopback. An invalid callback MUST NOT receive a redirect. For a validated callback, reject the wrong resource with `invalid_target` and missing or unsupported PKCE with `invalid_request`.

3. Require the [current administrator](/contracts/administration#browser-boundary) on authorization, `GET` and `POST /admin/oauth/consent/{interaction}` and resumption at `GET /admin/oauth/authorize/{interaction}`. Follow the server-supplied locations and retain cookies. Interaction IDs use letters, digits, `_` and `-`. Interaction and authorization session lifetimes are 600 seconds. Bind the interaction to the browser and require a CSRF token bound to the UID and interaction. A missing, expired or mismatched interaction gives `400`. No recognized requested scope means no approval.

4. Show the verified UID, self-reported client name, callback host including port and **only** the requested admin scopes. Preselect only `admin:read` if requested. Explain that `admin:inference` can expose credentials by changing destinations. POST a same-origin form with `csrf`, `decision` and repeated `scope` fields. `approve` selects the intersection of submitted and requested permissions; `full` selects all requested permissions. Any other decision, including `deny`, or an empty selection returns `access_denied`. Foreign or missing Origin or invalid CSRF gives `403`. Check authority again before saving a separate grant for the UID, client, resource and selected permissions. Grant lifetime is 90 days.

5. Resume authorization. The final `303` carries the result in the validated redirect URI's query: `code` on success or `error` on denial, `iss=O` and the original `state` when supplied. Clients MUST check issuer and state. Never put an access or refresh token in this redirect.

Consent and local browser errors return escaped HTML, `Cache-Control: no-store` and `Referrer-Policy: same-origin`. Use `Content-Security-Policy: default-src 'none'; style-src 'sha256-<hash>'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'` with the base64 SHA-256 digest of the embedded stylesheet. A non-administrator gives `403`; an unavailable registry gives `503`. Machine errors MUST NOT become HTML sign-in pages. Consent and connection POSTs use `application/x-www-form-urlencoded` (`415` otherwise), at most 8,192 bytes (`413` above).

## Exchange, refresh and revoke

Use `application/x-www-form-urlencoded` POSTs. The public client identifies itself with `client_id`. Send the exact resource on exchange and refresh; omission uses the granted resource. Never substitute a browser cookie, Telegram token, workspace credential or identity header.

| Endpoint | Fields besides `client_id` | Result |
| --- | --- | --- |
| `token` | `grant_type=authorization_code`, `code`, `code_verifier`, `redirect_uri`, `resource` | A single-use code lives 60 seconds. Verify client, S256 proof, resource and callback (if supplied it must match the authorization request). |
| `token` | `grant_type=refresh_token`, `refresh_token`, `resource`, optional `scope` | Rotate the refresh token. A requested subset can narrow the new access token, never expand the grant. |
| `revoke` | `token`, optional `token_type_hint=access_token` or `refresh_token` | RFC 7009: `200`, empty body, including for an unknown token. A public client cannot revoke another client's tokens. |

Both token flows MUST check the live grant, client, UID and current administrator. On success return `200` JSON with opaque `access_token`, `token_type: "Bearer"`, `expires_in: 900`, effective space-delimited `scope` and a new opaque `refresh_token` when the registration permits refresh. Refresh tokens live 30 days per issuance; neither token outlives the grant's authority. Browser sign-out does not revoke a grant. Consume codes and rotating tokens at most once. Replay of a consumed, still-recorded code or refresh token with otherwise valid parameters invalidates the grant and its credentials. A wrong verifier alone does not consume an unused code.

OAuth failures use JSON `error` and optional `error_description`. Expect `400` for `invalid_request`, `invalid_target`, `invalid_scope`, `unsupported_grant_type` or `invalid_grant` (including an expired, revoked or replayed credential, failed proof or an account no longer authorized). Failed client authentication gives `401 invalid_client`. Never retry a refresh with the old token after success.

Revoking a matching refresh token removes the grant and its credentials. In the reference provider, revoking an access token also withdraws credentials tied to that grant but retains the grant record. To remove the connection itself, use the panel.

## Manage connections

`/admin/mcp/` shows the resource URL and [browser-authenticated](/contracts/administration#browser-boundary) connections. Use `/admin/api/mcp/connections/` with the same live administrator check. Return JSON with `Cache-Control: no-store`.

- GET: `200 {"grants":[{"id":"<grant-id>","name":"Example reader","createdAt":1797709200,"scopes":["admin:read"]}]}`. List the current UID's unexpired grants newest first. `id` is a string, `createdAt` is the issue time in Unix seconds, `name` is the registered name or `MCP client`, `scopes` the granted strings for R. Do not return credentials.
- POST: same-origin form field `id` selects one grant, or `all` for all of this UID's live grants. Atomically remove selected grants and associated credentials. Return `200 {"revoked":true}` even if none matched. Do not delete registrations or another UID's grants. Missing or empty ID gives `400`. Use the form errors above, `403` for authorization or origin failure and `503` for registry or service failure, with `{"error":"<message>"}`.

## Resource authentication

Check every request, including discovery **within MCP** and GET/DELETE at the resource. A supplied `Origin` MUST equal O (`403` otherwise); absent Origin is allowed. Require `Authorization: Bearer <token>` with case-insensitive scheme, one space and 1–256 ASCII letters, digits, `_` or `-`. Look up the unexpired access token for R and its unexpired grant. Account and client MUST agree. No self-asserted scopes. Check the live [admission registry](/contracts/admission) before dispatch and again at each authorized tool operation. Return `Cache-Control: no-store`.

Missing credentials give `401` with an empty body and this `WWW-Authenticate` header, substituting the deployment origin:

```http
WWW-Authenticate: Bearer resource_metadata="https://dsh.example.com/.well-known/oauth-protected-resource/api/mcp", scope="admin:read admin:users admin:inference"
```

Append `, error="invalid_token"` for a supplied invalid, expired, revoked or wrong-audience credential. Valid token but wrong current administrator gives `403`; an unavailable or invalid registry or verification service gives `503`. These `403` and `503` responses carry JSON `{"error":"<message>"}`. Transfer of the first position denies the old UID immediately on the next check; it does not itself delete grants. Restoring the UID can restore use of still-valid credentials.

## Transport

POST one UTF-8 JSON-RPC 2.0 message per request, at most 65,536 bytes. Send `Content-Type: application/json`, `Accept: application/json, text/event-stream`, bearer credentials and the applicable protocol headers. Use Streamable HTTP, no persistent session ID, standalone event stream or session deletion. Each accepted RPC request receives `200 text/event-stream`; parse SSE `data:` as JSON-RPC and correlate the final `result` or `error` by ID. Accepted notifications receive `202` without a result. Reauthenticate on every POST.

- **`2025-11-25`**: `initialize` with `params` containing `protocolVersion`, `clientInfo: {name,version}` and `capabilities: {}`. Check the returned `protocolVersion`, `serverInfo` and tools capability. Send `notifications/initialized` without `id`. Include `MCP-Protocol-Version: 2025-11-25` on subsequent requests.
- **`2026-07-28`**: use `server/discover` instead of initialization. Verify `supportedVersions` contains `2026-07-28` and check `capabilities`. On every request send `MCP-Protocol-Version: 2026-07-28`, `Mcp-Method` equal to `method` and, for calls, `Mcp-Name` equal to `params.name`. Include the following `params._meta` object alongside method arguments (`clientInfo` optional). Complete results use `resultType: "complete"`; server identity is in `_meta["io.modelcontextprotocol/serverInfo"]`.

```json
{
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": {"name":"example-reader","version":"1.0"},
  "io.modelcontextprotocol/clientCapabilities": {}
}
```

The reference identity is `cloud-dsh-admin`, version `1.0.0`. Use `tools/list` with no tool parameters and `tools/call` with `params: {name: string, arguments: object}`. Do not assume a previous exchange selected a version for a new request. For example, after 2025 initialization, send:

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_users","arguments":{}}}
```

The terminal SSE event contains the result. Here `REV` stands for the returned registry revision:

```text
data: {"jsonrpc":"2.0","id":2,"result":{"structuredContent":{"data":{"users":["123","456"],"version":"REV"}},"content":[{"type":"text","text":"{\"data\":{\"users\":[\"123\",\"456\"],\"version\":\"REV\"}}"}]}}

```

Transport errors are distinct from tool results. After authentication, GET and DELETE give `405` with `Allow: POST`, oversized requests `413`, wrong media type `415`, and legacy requests missing either accepted type `406` (JSON-RPC code `-32000`). Malformed JSON gives `400` (`-32700`). A malformed modern envelope gives `400` (`-32602`), inconsistent or missing required modern headers `400` (`-32020`), unsupported modern revision `400` (`-32022`). Parse JSON-RPC `error: {code,message,data?}` even on a successful HTTP exchange. Unknown methods use `-32601`; unknown tool names use `-32602`. Never infer a successful edit from HTTP status alone.

## Tool catalog

Expose all 16 tools to authenticated clients in both revisions. `tools/list` returns `tools[]` with `name`, description, object `inputSchema` and `outputSchema`, annotations and `_meta.securitySchemes: [{type:"oauth2",scopes:[requiredScope]}]`. Scopes are independent; write permission does not imply read. All tools set `openWorldHint: false`. Reads alone set `readOnlyHint: true`; only `revoke_user` and `delete_*` set `destructiveHint: true`. Authorization is enforced on calls, not by filtering discovery.

### Reads

Require `admin:read`. `arguments` and `data` use [snapshot types and redaction](/contracts/administration#snapshot). Return `structuredContent: {data: ...}` and one `content` item `{type:"text",text: ...}` containing the JSON serialization of that wrapper. Unavailable data is `null`, not a successful empty list.

| Tool | Arguments | `data` |
| --- | --- | --- |
| `get_overview` | `{}` | `{userCount: Count, version: string, inferenceCatalogAvailable: boolean}`; distinct member count, registry revision, catalog non-null |
| `list_users` | `{}` | `{users: UID[], version: string}` |
| `get_user` | `{uid: UID}` | `{uid: UID, sleep: SleepView or null, access: AccessView or null}` |
| `get_usage` | `{uid: UID}` | `Period[]` or `null` |
| `get_usage_errors` | `{uid: UID}` | `UsageError[]` or `null` |
| `get_inference_catalog` | `{}` | `Catalog` or `null` |

### Writes

Each call takes exactly the listed fields **plus** `version: string` from the indicated read. The tool supplies `action` and, for deletes, `value: null`. Apply the corresponding [command, validation, dependency and publication rules](/contracts/administration#commands). A set operation requires a non-null value. Return `structuredContent: {saved:true}` and `content: [{type:"text",text:"Saved. Services reload independently."}]`.

| Scope | Tool | Command | Fields besides `version` | Revision source |
| --- | --- | --- | --- | --- |
| `admin:users` | `admit_user` | `admit` | `uid: UID` | `list_users` |
| `admin:users` | `revoke_user` | `revoke` | `uid: UID` | `list_users` |
| `admin:users` | `set_sleep_policy` | `sleep` | `uid: UID`, `sleep: Sleep` | `get_user` sleep |
| `admin:users` | `set_provider_access` | `access` | `uid: UID`, `access: map<ProviderId,boolean>` | `get_user` access |
| `admin:inference` | `set_upstream` | `upstream` | `id: Key`, `value: Upstream` | `get_inference_catalog` |
| `admin:inference` | `delete_upstream` | `upstream` | `id: Key` | `get_inference_catalog` |
| `admin:inference` | `set_provider` | `provider` | `id: ProviderId`, `value: Provider` | `get_inference_catalog` |
| `admin:inference` | `delete_provider` | `provider` | `id: ProviderId` | `get_inference_catalog` |
| `admin:inference` | `set_model` | `model` | `provider: ProviderId`, `id: Text`, `value: Model` | `get_inference_catalog` |
| `admin:inference` | `delete_model` | `model` | `provider: ProviderId`, `id: Text` | `get_inference_catalog` |

### Tool errors

For invalid tool arguments, missing scope, a failed live check inside a handler or an [administration error](/contracts/administration#errors), return a tool result with `isError: true`, one text item explaining the failure and no success payload. Do not publish. A conflict reports `Configuration changed. Refresh before saving.` Unexpected file errors report `Configuration unavailable.` Never include raw upstream errors or literal stored headers in either encoding.

For missing permission, also return `_meta["mcp/www_authenticate"]` as a one-element string array. Use the resource challenge above with `scope` set to the single required permission and append `, error="insufficient_scope", error_description="This connection was not granted the required permission."`. Request new consent rather than retrying the same token.

## Replacement and persisted format

An upgrade or replacement MUST preserve existing registrations, grants and valid tokens without re-registration, renewed consent or token replacement by the client. Keep issuer, resource, callback matching, IDs, granted and denied scopes, remaining lifetimes, revocations and replay protection. A migration is allowed. Do not reset lifetimes, revive consumed credentials or turn an unavailable store into an empty deployment. See [persistence](/contracts/persistence) and [cutover checks](/architecture/admin-mcp#replacement-checklist).

The following is the **source format for import**, not a required replacement database. The current private SQLite file is `MCP_OAUTH_DATABASE` (`/data/oauth.sqlite` in the `mcp-oauth` volume). Take a consistent copy with the old writer stopped. Both tables are strict. The columns in storage order are:

```text
models(model TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
       expiry INTEGER, uid TEXT, user_code TEXT, grant_id TEXT,
       PRIMARY KEY(model,id))
secrets(name TEXT PRIMARY KEY, value TEXT NOT NULL)
```

`payload` is a JSON object from the `oidc-provider` 9.16.2 adapter. Preserve payload fields, including extensions and nulls. Nullable lookup columns copy `payload.uid`, `payload.userCode` and `payload.grantId` respectively; **`uid` is not the administrator**. Use `accountId` for that. `expiry` is the absolute Unix second computed on save, or SQL NULL when no adapter TTL was supplied. A row with `expiry <= now` is unusable even before pruning. Respect payload `exp` too. `iat`, `exp`, `iiat`, `authTime` and `consumed` are Unix seconds when present.

| `model` | `id` and payload interpretation |
| --- | --- |
| `Client` | Plain client ID. Registration metadata uses wire names: `client_id`, `client_id_issued_at`, `client_name` if supplied, `redirect_uris`, `application_type`, `response_types`, `grant_types`, `token_endpoint_auth_method`, optional `scope` and other accepted metadata. Retain clients even without a grant. |
| `Grant` | Plain grant ID (`jti`). `accountId` is the case-sensitive UID, `clientId` links to `Client`. `resources[R]` is a space-separated scope string. Subtract `rejected.resources[R]` if present. `iat` supplies connection creation time. |
| `AccessToken` | Digest key. `accountId`, `clientId`, `grantId`, `aud` equal to R, `scope` space-delimited. Verify the grant, audience and expiry on use. |
| `RefreshToken` | Digest key. Same account, client and grant links; `resource` carries the resource indicator (string or list), `scope` the scope string. Retain original issue time `iiat`, `rotations`, `consumed` and session-binding fields when present. Apply grant restrictions on refresh. |
| `AuthorizationCode` | Digest key. Preserve account, client, grant, `resource`, `scope`, `redirectUri`, `codeChallenge`, `codeChallengeMethod`, `consumed` and expiry for code verification and replay detection. |
| `RegistrationAccessToken` | Digest key; preserve associated client metadata and lifetime if present. This is not an MCP bearer credential. |
| `Interaction`, `Session` and other rows | Plain adapter ID. Preserve the JSON and secondary keys when transferring the store, including session and resume state. These rows confer no independent MCP access. |

For exactly the four digest-keyed models, `id` is lowercase hexadecimal SHA-256 of the UTF-8 **opaque credential string**, without `Bearer `, salt or decoding. `jti` is omitted from stored JSON; the reference adapter restores it from the presented string after lookup. Copy digests as-is; support that lookup for outstanding credentials. Do not hash a stored digest again. Token and grant payloads include `kind`, `iat` and `exp`. Link each credential's `grant_id` to the **plain** `Grant.id`. Check that the grant still exists; absence is not permission to reconstruct it. Keep consumed rows until expiry for replay detection. Consumption atomically changes absent/null `payload.consumed` to the current second on an unexpired row only once.

`secrets` holds `csrf` and `cookies` as unpadded base64url strings generated from 32 random bytes each, and `signing-key` as a JSON-encoded private RSA JWK. Preserve the string values and key material privately. They are separate from Telegram login secrets and inference credentials. Never put this store in shared policy files, client output or migration logs.

## Compatibility scenarios

Use the [shared fixture](/contracts/overview) with `123` first, `456` second, the overlay enabled and HTTPS clients. Use independent grants for destructive cases. Exercise the public routes, including after replacement.

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| MCP-01 | No browser session | POST without credentials; follow challenge and fetch both resource paths and issuer metadata | `401`, no login redirect; both resources identify R, issuer O advertises S256 and registration, no client ID metadata document support |
| MCP-02 | No registration | Register example client, then a non-loopback HTTP callback and a list of 11 URLs | First `201` with client ID; others `400` |
| MCP-03 | Native HTTP loopback registration | Authorize with another port, then another path | Port change reaches consent; changed path gives `400` without callback redirect |
| MCP-04 | Valid registration and admin session | Authorize with wrong resource, then without challenge | Callback reports `invalid_target`, then `invalid_request`; neither returns a code |
| MCP-05 | Client name contains HTML metacharacters; request read and users | Load consent as `456`, then `123`; submit with bad Origin and bad CSRF separately | `403` for `456`; escaped name and callback visible to `123`, read alone checked, no inference choice or scripts; both bad POSTs `403` |
| MCP-06 | Fresh consent for each attempt | Deny, approve none, then approve read only while submitting an unrequested scope | First two callbacks carry `access_denied`; last echoes issuer and state and yields only read access |
| MCP-07 | Fresh code | Exchange with wrong verifier, correct verifier, then replay correct exchange | `400`, `200` with 900-second bearer, `400 invalid_grant`; replay invalidates issued credentials |
| MCP-08 | Valid refresh token | Refresh once, replay old refresh, call with rotated access token | New distinct refresh token, then `invalid_grant`; resource gives `401` |
| MCP-09 | Valid bearer and working browser session | Send cookie and identity alone, invalid bearer, valid bearer with foreign Origin, then valid bearer without Origin | `401`, `401 invalid_token`, `403`, then success |
| MCP-10 | Read grant | Initialize 2025 client and discover 2026 server; list and call `list_users` with both | Both receive SSE, same 16 tools, ordered users and identical registry revision without session IDs |
| MCP-11 | Valid bearer | Send GET, DELETE, a 65,537-byte POST and a modern call with wrong `Mcp-Name` | `405`, `405`, `413`, `400` with `-32020`; no edit |
| MCP-12 | Read-only bearer and current registry revision | Call `admit_user`, then call an unknown tool | First yields `isError` and `admin:users` challenge; second RPC `-32602`; registry unchanged |
| MCP-13 | Read and users grant | Use `list_users` revision to admit `789`; reuse it for another edit | `saved:true`, then conflict tool error; browser sees only first change |
| MCP-14 | Read and inference grant; literal stored header and upstream error body | Read catalog and errors, then try deleting a routed upstream | Neither encoding leaks values; headers `null`; deletion yields tool error and route remains |
| MCP-15 | Live access, refresh and separate unexchanged code | Transfer first position to `456`; call, refresh and exchange, then break registry and call again | Old UID gets resource `403`, both token requests fail, broken registry gives resource `503` for otherwise valid token |
| MCP-16 | Two grants for `123` | Sign out, call with both, sign back in, revoke one from panel, then `all` | Sign-out preserves both; first revocation denies only selected token family; final list empty and both refreshes fail |
| MCP-17 | Registered client, unexpired partial grant, rotated pair, consumed prior refresh, separate revoked grant | Replace service with retained or migrated store; list grants, call with both bearers, refresh, authorize again with old client ID, then replay prior refresh | Same live grant ID, creation time and scopes; existing live access and refresh work; no registration needed; revoked credentials stay invalid; replay detected |
| MCP-18 | Two independent connections | POST one refresh token to `revoke` twice; try both connections | Both revocations return `200`; only that grant disappears and its bearer fails |
| MCP-19 | Bearer issued before replacement, still within its 900-second lifetime | Replace service, call before original expiry and again after it, then refresh with the unexpired refresh token | First call succeeds, second gives `401 invalid_token`, refresh works without new consent; replacement did not reset the lifetime |
