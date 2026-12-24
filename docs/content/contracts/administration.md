---
title: Administration
description: Read a redacted policy snapshot, submit a versioned edit and check the resulting files from another client.
---

To keep `456` awake, sign in as the administrator and request `GET /admin/api/?uid=456`. Copy `sleep.version` into this `POST /admin/api/` body, replacing the placeholder:

```json
{"action":"sleep","uid":"456","version":"<sleep.version>","sleep":{"enabled":false}}
```

Expect `200` with `{"saved":true}`. Read again: `sleep.value` is `{"enabled":false}`. The [controller](/contracts/configuration) consumes the change independently. [Admin MCP](/contracts/admin-mcp) uses these same operations and revisions. See [contract conventions](/contracts/overview) and the [operator guide](/guides/administration).

## Browser boundary

When enabled, `/admin` and `/admin/` MUST reach the panel through [verified browser identity](/contracts/identity), without a [workspace wake](/contracts/routing). The panel MUST check the configured identity header against the **first nonblank UID** in the live [admission registry](/contracts/admission) on each protected page and API request. No fallback to a query parameter, MCP credential or cached administrator. A missing, nonregular, unreadable, malformed or empty registry grants no authority. The dashboard and `/admin/mcp/` deny failed identity checks with `403`; the APIs distinguish denial from registry failure below. These are service responses after ingress, which may itself require sign-in.

Browser writes MUST carry `Origin` exactly equal to the configured public HTTPS origin (`ADMIN_ORIGIN`). The policy API MUST return JSON with `Cache-Control: private, no-store`, including errors. Send `Content-Type: application/json` on POST; parameters after `;` are allowed. The [connections API](/contracts/admin-mcp#manage-connections) uses form data instead.

## Snapshot

`GET /admin/api/` returns `200` with the following object. Optional query `uid` selects a member; omission selects the administrator. The selector never changes the caller's authority. In the schemas below `?` means optional, `T[]` an array, `map<K,V>` a JSON object keyed by K, and `|` alternatives. `UID` follows [file conventions](/api/conventions). Versions are strings. All fields are required unless marked optional.

```text
Snapshot = { users: UID[], id: UID, version: string,
             sleep: SleepView | null, access: AccessView | null,
             catalog: Catalog | null, usage: Usage | null }
SleepView = { version: string, defaults: { enabled: boolean, timeout: Duration }, value: Sleep }
Sleep = { enabled?: boolean, timeout?: Duration }
AccessView = { version: string, value: map<ProviderId,boolean> }
Catalog = { version: string, upstreams: UpstreamView[], providers: ProviderView[] }
UpstreamView = { id: Key, baseURL: string, headers: Headers | null }
ProviderView = { id: ProviderId, displayName: Text, enabled: boolean, models: Model[] }
Usage = { periods: Period[], errors: UsageError[] }
Period = { period: "hourly" | "daily" | "weekly" | "monthly" | "allTime",
           expires: Count | null, rows: Row[] }
Row = { provider: Key, alias: Key, requests: Count, missingUsage: Count,
        input: Count, output: Count, cacheRead: Count, cacheWrite: Count, reasoning: Count }
UsageError = { timestamp: Count, vprovider: Text, model: Text, status: Count }
```

- `users` lists distinct UIDs in order of first appearance; `id` is the selected UID. `version` at the root covers membership.
- `sleep.defaults` resolves built-ins and global settings only. `sleep.value` and `access.value` report explicit scoped settings only. Missing overrides give `{}`. Omitted provider flags inherit; the provider's default is in `catalog.providers[].enabled`.
- `catalog` projects the [inference policy](/contracts/inference), including routes, without resolving environment variables. Convert the `upstreams` and `vproviders` maps to arrays, adding the map key as `id` and preserving each provider's model order. A missing global file gives two empty lists. A readable catalog does not establish that the proxy is running or has the referenced variables.
- `usage` projects [usage](/contracts/usage) without writing the file. `Count` is a nonnegative safe integer. Return all five periods in the order shown. For an active finite bucket, `expires` is start plus [lifetime](/api/usage#periods) in Unix seconds. Missing or expired buckets have `rows: []` and `expires: null`; `allTime` always has `expires: null`. Flatten each active provider/alias pair into one row. Return errors with `timestamp >= now - 86400` in reverse file order. With no usage file, return all five periods with empty rows and an empty `errors` list.

A bad section MUST NOT invalidate unrelated sections. Return `null` for a section whose inputs cannot be read or decoded, including a nonregular file or unsupported YAML aliases. Global inference policy that fails the panel's schema makes **both** catalog and access unavailable. An override referencing a nonexistent provider makes access unavailable. Invalid controller defaults or scoped settings make sleep unavailable. A section at `null` is not an empty policy; repair the input before editing. The panel reads current files, not a service's last good snapshot.

The panel's usage reader accepts a subset of fields from the [full writer schema](/api/usage#snapshot-schema). It also tolerates omitted buckets, an omitted `errors` list and a missing finite `start` (treated as zero). It requires the seven counts per row and the four visible error fields, ignoring additional fields. This tolerance does not change what the proxy must write.

### Editable types and redaction

```text
Upstream = { baseURL: string, headers?: Headers }
Headers = map<HeaderName,Template>
Provider = { displayName: Text, enabled: boolean }
Model = { id: Text, name: Text, contextWindow?: Positive, maxTokens?: Positive,
          input?: ("text" | "image")[], reasoning?: boolean,
          route: { upstream: Key, model: Text } }
```

`Text` is a string with at least one non-whitespace character. `Key` is `Text` except `__proto__`. `ProviderId` follows the [proxy ID grammar](/api/llm-proxy#policy-schema) and must also be a `Key`. `Positive` is a positive safe integer. `Duration` follows the [controller timeout grammar](/api/controller#settings).

Upstream URLs MUST be absolute and free of user information, query and fragment. Reads support HTTP and HTTPS; edits require HTTPS. Header names MUST be HTTP field-name tokens, unique ignoring case, and valid `Key`s. A template is exactly `${NAME}` or `{uid}`, optionally preceded by `Bearer `, where `NAME` matches `^[A-Za-z_][A-Za-z_0-9]*$`.

If any stored header fails the editable rules, return `headers: null` for the **whole** set; absent headers give `{}`. Never expose literal header values, expanded credentials, raw upstream errors or unlisted model extensions in the panel, API or MCP results. Error projections contain only `UsageError` fields. The base URL, public identifiers, labels, route and allowed templates **are visible**. Do not put credentials in them.

## Commands

`POST /admin/api/` accepts one JSON object. Include `action` (the literal string below), `version` (the indicated revision) and exactly the additional fields listed. Input objects are closed except for named maps. Reject unknown fields, type coercion and invalid identifiers. On success return `200` with `{"saved":true}`. No command grants arbitrary file access or execution.

| `action` | Revision from snapshot | Additional fields | Effect |
| --- | --- | --- | --- |
| `admit` | `version` | `uid: UID` | Append a new member. Reject existing members. |
| `revoke` | `version` | `uid: UID` | Remove an existing member except the administrator. Retain the home, policy and usage. |
| `sleep` | `sleep.version` | `uid: UID`, `sleep: Sleep` | Replace the whole scoped sleep mapping. `{}` removes it. Preserve all other controller settings. |
| `access` | `access.version` | `uid: UID`, `access: map<ProviderId,boolean>` | Replace all scoped provider overrides with `vproviders.<id>.enabled` flags. Reject unknown providers. `{}` restores inheritance for every provider. |
| `upstream` | `catalog.version` | `id: Key`, `value: Upstream` or `null` | Create or replace the entire upstream, including hidden headers. Omitted headers clear them. Delete only if no model references it. |
| `provider` | `catalog.version` | `id: ProviderId`, `value: Provider` or `null` | Create with no models or change defaults and label while keeping models. Delete only if no models or scoped references remain. |
| `model` | `catalog.version` | `provider: ProviderId`, `id: Text`, `value: Model` or `null` | In an existing provider, append, update in place or delete the specified alias. |

Admission writes MUST preserve case and relative order, remove duplicates and blank lines, and write one LF-terminated UID per member. Neither membership command may target the administrator. Transfer is an external registry replacement. Sleep and access require an admitted target, including when restoring inheritance.

`null` on a catalog command means deletion. An absent model is an error; deleting an absent upstream or provider with no references succeeds. Before provider removal, check **all** `llm-proxy/UID.config.yml` files with valid UIDs, including former members. Even a disabled override blocks deletion. Fail if a required file cannot be validated.

On model writes `value.id` MUST equal `id` and `route.upstream` MUST exist. Aliases are unique within each provider. On update, omitted `contextWindow` and `maxTokens` clear those fields; omitted `input` and `reasoning` keep prior values. Preserve existing extra model fields from disk without accepting them in commands. Validate the resulting catalog before publication.

## Revisions and publication

Clients MUST return the revision from the corresponding read, including for deletion. For interoperability across writers, compute lowercase hexadecimal SHA-256 over the UTF-8 bytes of compact `JSON.stringify` of the ordered array below. Each element is the entire unmodified UTF-8 file text (including line endings and comments) or JSON `null` for an absent file. Paths are relative to `config/`.

| Revision | Inputs in order | Only file written |
| --- | --- | --- |
| `version` | `allowed_ids` | `allowed_ids` |
| `sleep.version` | `controller/global.config.yml`, `controller/UID.config.yml` | `controller/UID.config.yml` |
| `access.version` | `llm-proxy/global.config.yml`, `llm-proxy/UID.config.yml` | `llm-proxy/UID.config.yml` |
| `catalog.version` | `llm-proxy/global.config.yml` | `llm-proxy/global.config.yml` |

Compare to current inputs before applying the edit; compare the target again before publication. A mismatch MUST fail with `409` without publishing. Identical bytes can have the same version across users and saves; a revision conveys no authority. Serialize edits through one writer. Publish a complete regular file by [atomic replacement](/api/conventions). Preserve owner, group and permission bits on replacement; new files use `0600`. Formatting and comments need not survive. There is no transaction across files or exclusion of independent external writers. See [persistence](/contracts/persistence).

## Errors

The policy API MUST return `{"error":"<message>"}` on rejection and MUST NOT publish the rejected edit. Use status for control flow. On a conflict, read again and reconcile before resubmitting. A lost response requires checking the current state.

| HTTP | Condition |
| --- | --- |
| `400` | Malformed JSON, invalid command, prohibited membership edit, unknown provider/model, invalid route, unsafe header or URL, or dependency prevents deletion |
| `403` | Missing or wrong verified administrator, or missing/mismatched write origin |
| `404` | Snapshot, sleep or access target not admitted |
| `409` | Revision mismatch: `Configuration changed. Refresh before saving.` |
| `415` | POST media type is not JSON |
| `422` | A required policy file cannot be decoded or validated during an edit |
| `503` | Missing configuration root, unavailable or empty registry, nonregular required file, or other storage failure |

## Compatibility scenarios

Use the [shared fixture](/contracts/overview) with `123` first, `456` second. Use current revisions and same-origin administrator requests unless specified.

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| ADMIN-01 | Both members signed in; workspaces stopped | Open `/admin/` and GET the API as each member | `123` sees both members and defaults to `123`; `456` receives `403`; no workspace starts |
| ADMIN-02 | Working session for `123` | Move `456` first, then try an empty, malformed, missing and unreadable registry | Old administrator gets API `403` after transfer; every broken or empty case gives `503`; restoration permits the first UID again |
| ADMIN-03 | Valid admit command | POST without Origin, with another origin, with a non-JSON type, then with an extra field, varying one condition at a time | `403`, `403`, `415`, `400`; registry bytes unchanged |
| ADMIN-04 | Blank lines and a duplicate `456` in registry | Admit `Alice`, then `alice`; attempt self-revocation | Distinct ordered members `123`, `456`, `Alice`, `alice` with final LF; self-revocation gives `400` |
| ADMIN-05 | `456` has a home and policy | Revoke `456`, read its snapshot, then readmit | `404` while revoked; retained policy visible again, home intact |
| ADMIN-06 | Scoped plugins and status; global timeout `30s` | Set scoped sleep to `enabled: false`, then `{}` | Defaults show `30s`; final scoped file lacks `sleep` and keeps plugins and status |
| ADMIN-07 | Two provider overrides | Submit just one `false` flag, then `{}` | Only that denial survives the first save; second gives empty `vproviders` and inherited defaults |
| ADMIN-08 | Read all revisions | Change only global controller file whitespace; save old sleep. Change catalog; save old access | Both give `409`; neither scoped file changes |
| ADMIN-09 | Stored upstream has one literal and one template header | Read, try an HTTP or literal edit, then replace with HTTPS and one valid template | Entire header set hidden; bad edits give `400`; only the new template remains |
| ADMIN-10 | Empty catalog | Create upstream, provider and model; edit provider; try deleting each referenced parent | Route survives provider edit; both deletions give `400`; removing model permits upstream removal |
| ADMIN-11 | Model has limits, input, reasoning and an extra field | Edit name and route only, supplying matching ID | Limits removed; input and reasoning retained; extra field retained only on disk |
| ADMIN-12 | Model-free provider referenced by former member | Delete provider, remove scoped reference externally, retry with current version | First `400`; second succeeds and provider disappears |
| ADMIN-13 | Malformed global catalog; readable sleep | Read snapshot and attempt catalog edit | `200`, catalog and access `null`, sleep readable; edit `422`, malformed bytes intact |
| ADMIN-14 | Expired daily and active all-time usage; errors aged one hour and two days with bodies | Read usage twice | Daily rows empty, all-time counts retained, only recent error metadata visible; file unchanged |
| ADMIN-15 | Two clients hold one registry revision | Admit different members with that revision, then reread | One success, one `409`; one complete new registry retains original owner and permissions |
