---
title: Managed inference
description: Exchange authorized provider catalogs and relay Chat Completions between a workspace and an upstream.
---

To check a replacement proxy, publish the [example catalog](/api/llm-proxy) in `config/llm-proxy/global.config.yml` with a recording gateway. From workspace `123`, discover `standard` and request `fast`. The gateway must see `example/fast` and the verified UID. The workspace sees the gateway's response, while [usage](/contracts/usage) records `standard/fast`.

The [managed inference API](/api/llm-proxy) is normative for policy types, metadata, methods, paths, request fields, response headers, limits and error statuses. This [contract](/contracts/overview) defines when and how the writer, workspace, proxy and gateway use them.

## Publish and select policy

An operator or [administration service](/contracts/administration) MUST publish each complete [policy document](/api/llm-proxy#policy-schema) by [atomic replacement](/api/conventions#publish-an-override). Trust writers with upstream credentials: choosing both a destination and an environment reference can send that credential to that destination. Never give the workspace the policy directory. The proxy consumes:

| Source | Selection and effect |
| --- | --- |
| `ALLOWED_IDS_PATH` | [Admission registry](/contracts/admission), `/config/allowed_ids` in the reference stack. Omitted means no registry check. A configured but inaccessible path fails closed. |
| `CONFIG_DIR` | Defaults to `/config/llm-proxy`. Failure to enumerate it makes global policy unavailable. |
| `global.config.yml` | In that directory, defines the entire catalog. Absence means an empty catalog regardless of scopes. A present, unreadable or invalid document makes policy unavailable. Validate even disabled providers and unused upstreams. |
| `<UID>.config.yml` | Only canonical UID filenames are scopes. Evaluate against the current global catalog. Invalid or unreadable scopes make policy unavailable for just that UID. Removing one restores inheritance, which may grant access. Ignore unrelated files, including usage snapshots. |

The proxy MUST load on startup, observe changes and recover from missed notifications. The reference reconciliation interval is ten seconds, not a guaranteed cutoff. Use complete loaded policy for each decision. Never silently retain an old permission after detecting invalid input. A successful reload restores service without a process restart. There is no transaction across files: removing a provider before its scoped references can temporarily invalidate those scopes. A rename is not a synchronous revocation barrier. The workspace and proxy refresh independently.

## Discover and publish routes

The [provisioned workspace](/contracts/provisioning) uses `CLOUD_DSH_LLM_URL` (default `http://llm-proxy:8080` if unset). An empty URL or missing or empty `CLOUD_DSH_LLM_TOKEN` disables discovery. Otherwise:

1. Request `GET /vproviders` at the origin root on startup and refresh periodically using the [workspace bearer](/contracts/inference-auth). Do not follow redirects. The reference workspace refreshes every ten seconds and times out individual attempts after five seconds.
2. The proxy MUST return only [enabled public profiles](/api/llm-proxy#discover-enabled-providers) for that UID. Discovery never calls an upstream. `200` with an empty mapping is success, distinct from denied or unavailable access.
3. Check the `api` and `apiKeyEnv` constants, presence of `displayName` and `baseURL`, and that `models` is an array. A failed check rejects the catalog as a unit. Use each profile's `baseURL` and the workspace token for completions. A custom discovery origin does not rewrite the advertised base. The proxy and its catalog are trusted to supply that address; keep the [internal alias](/architecture/networking) reachable. Only the DSH route gets the `cloud-dsh-` prefix. Preserve the alias and the public capabilities.
4. Replace managed routes as a set, including metadata changes under unchanged IDs. Empty discovery, timeout, redirect, non-success, unparsable JSON or a rejected profile withdraws managed routes. The next valid refresh restores them. Do not edit personal settings, require a core rebuild or leave the workspace unusable. The [Managed cards and picker](/api/llm-proxy#managed-providers-in-dsh) reflect live routes; they MUST NOT decide access.

## Decide at dispatch

Apply the following order to requests that reach the handler. The HTTP listener may enforce the [size limit](/api/llm-proxy#handle-failures) first.

1. Match the method and URL pathname. `GET /healthz` is public liveness only. Return `404` for unsupported endpoints, including wrong methods and extra trailing slashes. Never pass an arbitrary path or query upstream.
2. For discovery and `POST /<ProviderId>/v1/chat/completions`, authenticate first (`401`). Then check registry availability (`503`) and membership (`403`), then applicable policy availability (`503`). Return the catalog for discovery. For a POST, reject an unknown or disabled provider (`404`) before parsing the body.
3. Read and validate the [request object](/api/llm-proxy#send-a-chat-completions-request) (`413` or `400`). Before forwarding, the proxy MUST check admission and policy **again**, including after a slow upload or queue. Select entitlement and route from the same current policy. A now-disabled provider or absent alias yields `404`. Use a changed route even if discovery showed an earlier one. Do not dispatch a request already known to be cancelled.
4. Dispatch one POST to the selected upstream using the rewritten body and only trusted configured headers plus transport defaults. Do not relay caller authorization, cookies, identity headers or routing hints. No redirect following, retries or failover. Later revocation does not cancel an already dispatched generation. Every dispatch has one [settlement](/contracts/usage); no local refusal has one.

For example, with the global policy and the gateway variable set, the following exchange uses placeholders for credentials:

```http
POST /standard/v1/chat/completions HTTP/1.1
Host: llm-proxy:8080
Authorization: Bearer <workspace-token>
Content-Type: application/json

{"model":"fast","messages":[{"role":"user","content":"Hello"}],"stream":true,"stream_options":{"include_usage":false}}
```

The gateway receives the following application fields (transport framing omitted):

```http
POST /v1/chat/completions HTTP/1.1
Host: gateway.example.com
Authorization: Bearer <gateway-credential>
FUN_USER_ID: Bearer 123
Content-Type: application/json

{"model":"example/fast","messages":[{"role":"user","content":"Hello"}],"stream":true,"stream_options":{"include_usage":true}}
```

## Relay and termination

The proxy MUST preserve the upstream HTTP status and application body, including returned model names. Apply the [response header rules](/api/llm-proxy#send-a-chat-completions-request) even to redirects and errors. The response determines relay behavior, independently of the request's `stream` flag:

| Upstream result | Client observation |
| --- | --- |
| No upstream response, or ordinary body cannot be read before delivery | Local `502` if the client remains connected. |
| No body | Preserve status with an empty body. |
| Status below `400`, `Content-Type` starts with `text/event-stream` at a word boundary, case-insensitive, including parameters | Forward SSE incrementally without waiting for completion. Preserve bytes, comments, line endings, event order and any `[DONE]`. HTTP chunk boundaries need not match. |
| Other status below `400` | Ordinary body, including non-JSON and redirects. A missing media type defaults to `application/json`. |
| Status `400`–`599`, including an SSE media type | Relay the error as received, incrementally. History truncation MUST NOT truncate the relay. |

For example, send the first event and wait for the client to observe it before sending the rest:

```text
data: {"model":"example/fast","choices":[{"delta":{"content":"Hi"}}]}

data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":1}}

data: [DONE]

```

After streaming starts, a failed read MUST terminate the stream without a replacement status, JSON error, manufactured usage or synthetic `[DONE]`. A client disconnect or cancellation MUST cancel the upstream request; it cannot guarantee the provider stops computing. Apply the 120-second idle timeout. No end-to-end generation deadline or guaranteed usage report follows from it.

## Compatibility scenarios

Use the [external setup](/contracts/overview#running-a-scenario-from-outside), the opening fixture and a gateway that can hold, record and terminate responses. Use an independent client on the proxy network when registry changes could stop the workspace. Wait for observed reloads before testing changed policy. For local rejections, verify no new gateway request or [usage](/contracts/usage) beyond a successful control request.

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| INFER-01 | Registry invalid, gateway down | Get health, try an unsupported method, then discover without and with a valid token | `200 ok`, `404`, `401`, `503` respectively. Health does not imply access. |
| INFER-02 | Global example, no scopes | Discover for both UIDs, enable Premium for `123` only and refresh | Both start with Standard. Only `123` gains Premium. JSON is `no-store`, includes public capabilities and no route, secret or token value. |
| INFER-03 | Standard enabled | Set its scoped `enabled` to `false`; remove the file; remove global with a scope present | For the affected UID: empty discovery and POST `404`; inheritance restored; then empty catalog for everyone. |
| INFER-04 | Two admitted UIDs | Publish an unknown provider or route override in `123`'s scope, then repair it | Both managed endpoints return `503` for `123` only. `456` continues working. Repair restores `123`. |
| INFER-05 | Global policy active | In turn publish a duplicate alias, missing upstream, missing environment reference and string `reasoning`; restore valid policy with `reasoning: false` | Both UIDs get `503` for each invalid revision. Discovery recovers and includes boolean `false`. |
| INFER-06 | Working managed and personal models | Change model label, then fail discovery, then recover | Same managed route shows new label, disappears, then returns. Personal settings and core stay available. |
| INFER-07 | Valid token and enabled provider | Send malformed JSON, array body, empty model, nonboolean `stream`, streaming options array, unknown alias, then 33,554,433 bytes | First five give `400`, unknown alias `404`, oversized body `413`. No dispatch. |
| INFER-08 | Valid POST with final body bytes withheld | Revoke UID, confirm denial on discovery, then finish the upload. Repeat with access retained, changing route and label together and waiting for discovery to show the new label | Revocation gives `403` without dispatch. With access retained, only the new destination receives the request. |
| INFER-09 | Example gateway | Send example POST with caller cookie, conflicting UID header, query and extra option | Gateway sees trusted identity, configured credential, rewritten alias and forced usage with extra option preserved. No caller cookie or query. |
| INFER-10 | Gateway holds an SSE response with parameters | Deliver first event, revoke access, send remaining events including one over 1 MiB | Client sees first event before release, then remaining bytes intact. New calls denied. Only eligible reports count. |
| INFER-11 | Active SSE response | Disconnect the client; separately interrupt upstream mid-event | Gateway observes cancellation in first case. Second stream ends without an invented completion. Each dispatch counts once. |
| INFER-12 | Recording gateway | Serve a `307` with `Location`, a large `429` with `Set-Cookie`, then refuse connection | Preserve both HTTP statuses and complete bodies without those headers or a second call. Connection failure gives local `502`. |
| INFER-13 | Gateway accepts a non-streaming request | Return JSON with private model name and usage, omitting `Content-Type` | Same body and model name, `application/json`, `no-store`; usage attributed to the public alias. |
| INFER-14 | Workspace has active managed routes | Serve a redirect, a timeout and a catalog with one wrong `apiKeyEnv` among valid profiles, restoring valid discovery between trials | No request reaches the redirect target. Each failure withdraws all managed routes. Valid discovery restores them. |

## Replacement checklist

- **Writer and proxy reader:** exchange the [policy files](/api/llm-proxy#policy-schema), preserve inheritance and failure isolation, and verify [registry recovery](/contracts/admission).
- **Workspace and proxy server:** keep the [credential](/contracts/inference-auth), advertised URL, discovery shape, refresh and denial behavior compatible with the existing peer. Exercise both personal and managed models.
- **Proxy client and upstream:** check rewritten requests, identity, stream options, response timing, cancellation and [reported usage](/contracts/usage) with the actual supported gateways. Test interrupted responses as well as clean completions.
