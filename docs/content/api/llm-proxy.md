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
| `vproviders.<id>.models` | List of public model entries using [DSH pi-ai model fields](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/docs/config-catalog.md). `id` is the public alias and `name` is the display label. Discovery also includes `contextWindow`, `maxTokens`, `input` and boolean `reasoning` when present. |
| `models[].route` | Proxy-only mapping from that alias to a configured `upstream` and its exact `model` name. |

Several vproviders may share an upstream. Models within one vprovider may route to different upstreams. For example, add a second service to `upstreams`, then give one model a `route.upstream` naming that service. Keep its public `id` stable to preserve the name users select and the key recorded in [usage](/api/usage).

Use a single URL-safe path segment for each vprovider ID. Give each model a nonempty `id` unique within its vprovider and a `name`. Duplicate aliases, unresolved upstream references and missing header environment variables invalidate the global policy. A scoped file can change only `enabled` on existing vproviders. All entitled users see the same models and routes.

## Workspace requests

The proxy is internal. `GET /healthz` returns `200` without authentication when the service is running. It does not check user access or upstream availability. Discovery and inference both use `Authorization: Bearer <workspace-token>`. The credential identifies the workspace, not an upstream account.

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

An admitted user with no enabled providers receives `{"providers":{}}`. `apiKeyEnv` names the workspace token variable. Discovery excludes its value, private routes, upstream headers and secrets.

### Send a Chat Completions request

Send `POST /standard/v1/chat/completions` with a JSON body such as:

```json
{"model":"fast","messages":[{"role":"user","content":"Hello"}],"stream":true}
```

The proxy sends `example/fast` to the configured gateway. It builds request headers from trusted settings and the verified UID. Caller headers cannot select the destination, credentials or identity. For `stream: true` the proxy sets `stream_options.include_usage` to `true`, preserving other stream options. Choose a gateway that accepts this option.

Responses retain upstream model names. The proxy relays server-sent events as they arrive. It forwards events larger than 1 MiB without inspecting them for [usage](/api/usage). A disconnect cancels upstream work. An interrupted stream ends without a synthetic completion event. The idle timeout is 120 seconds.

### Handle failures

| Status | Proxy condition |
| --- | --- |
| `400` | Malformed JSON, absent or invalid `model`, or invalid streaming options. |
| `401` | Missing or invalid workspace credential. |
| `403` | UID not admitted by the [access registry](/api/conventions#admit-or-revoke-a-user). |
| `404` | Unknown or disabled vprovider, unknown model alias or unsupported endpoint. |
| `413` | Request body exceeds 32 MiB. |
| `502` | Upstream transport failure before a response can be delivered. |
| `503` | Configured registry unavailable or invalid, or applicable policy invalid. |

Upstream HTTP errors retain their status and body, including bodies larger than the [usage history limit](/api/usage#inspect-upstream-errors). The proxy does not follow redirects, retry requests or switch upstreams.

## When changes take effect

The proxy watches for updates and reconciles every 10 seconds. Authorization uses the current in-memory policy at dispatch. A file write is **not** an immediate cutoff: requests may start before the new policy is loaded. Already dispatched generations can finish. The DSH catalog refreshes separately, so a newly denied provider can remain visible briefly.

| Condition | Result |
| --- | --- |
| No global file | Empty managed catalog. |
| No scoped file | Inherit global entitlements. |
| Invalid global policy | Deny all managed inference until repaired. |
| Invalid scoped policy | Deny managed inference for that user until repaired. |
| Proxy absent or unavailable | Workspaces and personal providers remain usable. |

The proxy reports [usage](/api/usage). Your application decides whether to change access. There is no built-in billing, pricing, or quota enforcement.
