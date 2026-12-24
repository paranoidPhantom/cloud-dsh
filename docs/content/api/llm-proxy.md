---
title: Offer managed inference
description: Route model requests through shared providers and grant access per user.
---

An **upstream** is a service you pay or operate. A **vprovider** is a named collection of models you offer inside DSH. Users see the names and capabilities you choose, not your upstream credentials.

## Offer one model to everyone and another to selected users

Supply `GATEWAY_API_KEY` to the proxy only. Publish `config/llm-proxy/global.config.yml`:

```yaml
upstreams:
  gateway:
    baseURL: https://gateway.example.com/v1
    headers:
      Authorization: "Bearer ${GATEWAY_API_KEY}"
      FUN_USER_ID: "Bearer {uid}"

vproviders:
  standard:
    enabled: true
    displayName: Standard
    models:
      - id: fast
        name: Fast
        contextWindow: 128000
        maxTokens: 8192
        input: [text]
        route:
          upstream: gateway
          model: example/fast

  premium:
    enabled: false
    displayName: Premium
    models:
      - id: smart
        name: Smart
        contextWindow: 256000
        maxTokens: 32768
        input: [text, image]
        reasoning: true
        route:
          upstream: gateway
          model: example/smart
```

Replace the example URL, upstream model names and capabilities with those of your service. A new user gets **Standard** without a scoped file. No controller patch or per-user API key is necessary.

To give user `123` both providers, publish `config/llm-proxy/123.config.yml`:

```yaml
vproviders:
  premium:
    enabled: true
```

To stop that user's access to both providers, replace the scoped document with:

```yaml
vproviders:
  standard:
    enabled: false
  premium:
    enabled: false
```

This does not affect personal providers. A new globally enabled vprovider would be inherited unless explicitly disabled. See [file conventions](/api/conventions) before removing overrides.

## Managed providers in DSH

DSH automatically discovers every vprovider enabled for the user. Each appears as a read-only **Managed** card in **Settings → Models**. Its models appear in the model picker. Users can still add and edit personal providers, but cannot edit or delete managed providers. The proxy checks access on every request, regardless of what the UI shows.

Use the following names for the **Standard** example:

| Where | Provider | Model |
| --- | --- | --- |
| Proxy policy, discovery and usage | `standard` | `fast` |
| [DSH default model](/api/cordis) | `cloud-dsh-standard` | `fast` |
| Settings and model picker | Standard | Fast |

DSH reserves the `cloud-dsh-` prefix for managed provider routes. Only the DSH route uses `cloud-dsh-<vprovider-id>`. Keep the original ID in proxy URLs and policy files. Use the public model alias (`fast`), not the upstream model name (`example/fast`), when selecting a default.

## Define routes once

| Global field | Purpose |
| --- | --- |
| `upstreams.<id>.baseURL` | Upstream API base, including any version prefix. The proxy forwards Chat Completions to its `/chat/completions` path. |
| `upstreams.<id>.headers` | Operator-controlled request headers. `${NAME}` reads the proxy environment. `{uid}` inserts the authenticated user's ID, not a caller-supplied header. |
| `vproviders.<id>.enabled` | Default entitlement. Set explicitly for each vprovider. This is the only field a scoped override can change. |
| `vproviders.<id>.displayName` | Name shown to users in DSH. |
| `vproviders.<id>.models` | List of public model entries using [DSH pi-ai model fields](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/docs/config-catalog.md). `id` is the public alias and `name` is the display label. Discovery also includes `contextWindow`, `maxTokens`, `input` and boolean `reasoning` when present. |
| `models[].route` | Proxy-only mapping from that alias to a configured `upstream` and its exact `model` name. |

Several vproviders may share an upstream. Models within one vprovider may route to different upstreams. For example, add a second service to `upstreams`, then give one model a `route.upstream` naming that service. Keep its public `id` stable to preserve the name users select and the key recorded in [usage](/api/usage).

### Policy schema

Publish complete UTF-8 YAML mappings using the [file conventions](/api/conventions). The following schema applies to the proxy. A particular [administration client](/contracts/administration) may support a narrower set of edits. Fields are required unless marked `?`. A mapping is an object, not a list or `null`. `map<K,V>` allows zero or more entries. `text` is a string containing at least one non-whitespace character. The proxy preserves case and does not trim identifiers. Use actual booleans and numbers, not quoted equivalents.

```text
global.config.yml = { upstreams: map<text, Upstream>, vproviders: map<ProviderId, Provider> }
Upstream          = { baseURL: text, headers?: map<HeaderName, text> }
Provider          = { enabled: boolean, displayName: text, models: Model[] }
Model             = { id: text, name: text, route: Route, reasoning?: boolean,
                      contextWindow?: positiveInteger, maxTokens?: positiveInteger,
                      input?: ("text" | "image")[] }
Route             = { upstream: text, model: text }

UID.config.yml    = { vproviders?: map<ProviderId, { enabled?: boolean }> }
```

- `ProviderId` is one or more ASCII letters, digits or characters from `-_.!~*'()`, except the whole IDs `.` and `..`. Use the literal ID as one path segment. Model aliases need not be URL segments. They must be unique within their provider. `route.upstream` must exactly match an upstream key.
- `positiveInteger` ranges from 1 through 9,007,199,254,740,991. Model arrays and `input` may be empty. The proxy preserves order and supplies no missing capability fields. It ignores extra fields on a model entry. Unknown fields in the other fixed mappings, including `route`, invalidate the document.
- `baseURL` must be an absolute HTTP or HTTPS URL without user credentials, query or fragment. The proxy strips trailing slashes from the normalized base and appends `/chat/completions`.
- `headers` defaults to an empty mapping. Use valid HTTP header names and values. The proxy starts with `Content-Type: application/json`, then sets each configured header, replacing any previous value of that name case-insensitively. In values only, replace every `${NAME}` with the named nonblank proxy environment value and every `{uid}` with the verified UID. Substitution is a single pass, not recursive. Other text stays literal. Missing variables, blank values or invalid resulting headers invalidate the global policy, even for an unused upstream.
- The global document must define **both** maps. An empty catalog can be written as `upstreams: {}` and `vproviders: {}` on separate lines. Each scoped key must name a current provider. `{}`, `vproviders: {}` and an empty mapping for a known provider all inherit. An empty file is not a mapping. A scoped boolean replaces only that provider's global `enabled`. All entitled users see the same models and routes.

## Workspace requests

The proxy is internal. `GET /healthz` returns `200` with the text `ok` without authentication. It does not check user access or upstream availability. Discovery and inference both use `Authorization: Bearer <workspace-token>`. The [credential](/contracts/inference-auth) identifies the workspace, not an upstream account. Match the method and path exactly; query parameters do not select a route and are not forwarded. See the [exchange and compatibility checks](/contracts/inference) for ordering and refresh behavior.

### Discover enabled providers

With the global example and no scoped override, `GET /vproviders` returns `200` with `Cache-Control: no-store` and this JSON:

```json
{
  "providers": {
    "standard": {
      "displayName": "Standard",
      "api": "openai-completions",
      "apiKeyEnv": "CLOUD_DSH_LLM_TOKEN",
      "baseURL": "http://llm-proxy:8080/standard/v1",
      "models": [
        { "id": "fast", "name": "Fast", "contextWindow": 128000, "maxTokens": 8192, "input": ["text"] }
      ]
    }
  }
}
```

The response is a JSON object with one required `providers` mapping keyed by enabled `ProviderId`. An admitted user with no enabled providers receives `{"providers":{}}`. Each value contains exactly:

| Field | Value |
| --- | --- |
| `displayName` | The provider's configured text. |
| `api` | Literal `openai-completions`. |
| `apiKeyEnv` | Literal `CLOUD_DSH_LLM_TOKEN`, never its value. |
| `baseURL` | `http://llm-proxy:8080/<ProviderId>/v1`, regardless of the incoming host. |
| `models` | Array in policy order. Each object has `id`, `name` and only the supplied `contextWindow`, `maxTokens`, `input` and `reasoning` fields from the [policy schema](#policy-schema). Preserve `false` and empty lists. |

Neither `enabled`, private routes, arbitrary model extensions, upstream headers nor credentials belong in discovery.

### Send a Chat Completions request

Send `POST /standard/v1/chat/completions` with a JSON body such as:

```json
{"model":"fast","messages":[{"role":"user","content":"Hello"}],"stream":true}
```

The endpoint is `POST /<ProviderId>/v1/chat/completions`. Send a UTF-8 JSON object with `Content-Type: application/json`, at most 33,554,432 bytes (32 MiB). The proxy parses the body as JSON regardless of the supplied media type.

| Request field | Validation and forwarding |
| --- | --- |
| `model` | Required nonempty string. Match the public alias exactly, then replace it with `route.model` (`example/fast` here). A nonempty string with no match gives `404`. |
| `stream` | Optional boolean. If absent, leave it absent. |
| `stream_options` | Only for `stream: true`, treat missing or `null` as `{}` and reject other non-object values, including arrays. Set `include_usage` to `true` even if supplied as `false`. Preserve other options. Otherwise pass the field through as received. |
| All other fields | Forward their JSON values. The upstream validates `messages`, tools and other Chat Completions fields. |

The proxy posts the rewritten JSON to the configured gateway. It builds headers from trusted settings and the verified UID. Caller headers cannot select the destination, credentials or identity. Choose a gateway that accepts `include_usage`.

Responses retain upstream status, body and model names. The proxy returns the upstream `Content-Type` (default `application/json`) and sets `Cache-Control: no-store`. It does not copy other upstream headers, including `Set-Cookie`, `Location` or `Retry-After`. It relays server-sent events as they arrive, even events larger than the 1 MiB [usage observation limit](/contracts/usage). A disconnect cancels the upstream request. An interrupted stream ends without a synthetic completion event. The idle timeout is 120 seconds.

### Handle failures

| Status | Proxy condition |
| --- | --- |
| `400` | Unreadable body, malformed JSON, non-object body, absent or invalid `model`, invalid `stream` or streaming options, or cancellation detected before dispatch. |
| `401` | Missing or invalid workspace credential. |
| `403` | UID not admitted by the [access registry](/api/conventions#admit-or-revoke-a-user). |
| `404` | Unknown or disabled vprovider, unknown model alias or unsupported endpoint. |
| `413` | Request body exceeds 32 MiB. |
| `502` | Upstream transport failure before a response can be delivered. |
| `503` | Configured registry unavailable or invalid, or applicable policy invalid. |

Proxy-generated rejections have an empty body and `Cache-Control: no-store`. The HTTP listener can reject oversized bodies with `413` before application checks; do not rely on its error headers or body. Upstream HTTP errors retain their status and body, including bodies larger than the [usage history limit](/api/usage#inspect-upstream-errors). The proxy does not follow redirects, retry requests or switch upstreams.

## When changes take effect

The proxy watches for updates and reconciles every 10 seconds. Authorization uses the current in-memory policy at dispatch. A file write is **not** an immediate cutoff: requests may start before the new policy is loaded. Already dispatched generations can finish. The DSH catalog refreshes separately, so a newly denied provider can remain visible briefly.

| Condition | Result |
| --- | --- |
| Readable directory, no global file | Empty managed catalog. Ignore scoped files. |
| No scoped file | Inherit global entitlements. |
| Cannot list the directory, or global file present but unreadable or invalid | Deny all managed inference until repaired. |
| Scoped file present but unreadable or invalid with a valid global file | Deny managed inference for that user until repaired or removed. |
| Proxy absent or unavailable | Workspaces and personal providers remain usable. |

The proxy reports [usage](/api/usage). Your application decides whether to change access. There is no built-in billing, pricing, or quota enforcement.
