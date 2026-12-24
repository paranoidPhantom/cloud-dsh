---
title: Read inference usage
description: Interpret per-model counters, usage periods and upstream error reports.
---

Read `config/llm-proxy/123.usage.yml` to see how many tokens upstreams reported for user `123` on `standard/fast`. The proxy owns this file. Do not edit it to reset a limit.

This excerpt shows a daily bucket and an upstream error:

```yaml
daily:
  start: 1797709200
  vproviders:
    standard:
      fast:
        requests: 12
        missingUsage: 1
        input: 14500
        output: 3400
        cacheRead: 12000
        cacheWrite: 0
        reasoning: 1200
errors:
  - timestamp: 1797792150
    vprovider: standard
    model: fast
    status: 400
    body: |
      {"error":{"message":"Maximum context length exceeded"}}
```

At `1797795600`, this daily bucket has expired. Treat its counters as zero even if the file hasn't changed. The next use starts a new daily period. This is not a sliding total of the previous 24 hours.

## Snapshot schema

The file is `config/llm-proxy/<UID>.usage.yml` using the [case-sensitive UID](/api/conventions#identify-users-consistently). A snapshot is one complete UTF-8 document. The proxy emits compact JSON followed by a newline, a subset of YAML. Readers must accept that representation. The excerpt above is **not** a complete file. All five buckets and `errors` are required, even when the list is empty.

```text
Snapshot = { hourly: Period, daily: Period, weekly: Period, monthly: Period,
             allTime: { vproviders: Providers }, errors: ErrorRecord[] }
Period   = { start: Count, vproviders: Providers }
Providers = map<ProviderId, map<ModelAlias, Counters>>
Counters = { requests: Count, missingUsage: Count, input: Count, output: Count,
             cacheRead: Count, cacheWrite: Count, reasoning: Count }
ErrorRecord = { timestamp: Count, vprovider: string, model: string,
                status: integer from 400 through 599, body: string, truncated?: true }
```

`Count` is an integer from 0 through 9,007,199,254,740,991. Dates are Unix seconds. Maps are objects and may be empty. `allTime` must not have `start`. Only `truncated` is optional on an error; omit it rather than writing `false`. Extra fields do not substitute for required fields. The proxy tolerates additional fields when reloading a snapshot. See [publication and recovery](/contracts/usage) for validation and failure handling.

Use the [public provider ID and model alias](/api/llm-proxy#policy-schema) as two separate, literal keys, including in error records. Do not prefix the provider with `cloud-dsh-` or use upstream model names. The file may contain keys that no longer appear in today's catalog. An absent file means no published snapshot. A missing model in a valid bucket has no recorded attempts in that bucket. A malformed or unavailable snapshot is not evidence of zero use.

## Periods

| Top-level key | Lifetime from first use |
| --- | ---: |
| `hourly` | 3,600 seconds |
| `daily` | 86,400 seconds |
| `weekly` | 604,800 seconds |
| `monthly` | 2,592,000 seconds (30 days) |
| `allTime` | Never expires |

Each finite bucket has its own `start` in Unix seconds, shared across all models for that user. It expires when `now >= start + lifetime`. The next attempt to finish starts a fresh bucket for the entire period, even if it started before expiry. Other periods continue independently. `allTime` has the same `vproviders` structure but no reset time.

## Interpret counters

Read counters at `<period>.vproviders.<vprovider>.<model>`. Each dispatched attempt counts once at termination, including upstream errors, transport failures and cancellations. Discovery and local rejections do not count. Use the last valid cumulative usage report, never the sum of repeated stream reports.

| Counter | Increment per attempt |
| --- | --- |
| `requests` | 1, whether or not a report arrived. |
| `missingUsage` | 1 only when no usable report arrived. |
| `input` | `usage.prompt_tokens` |
| `output` | `usage.completion_tokens` |
| `cacheRead` | `usage.prompt_tokens_details.cached_tokens` |
| `cacheWrite` | `usage.prompt_tokens_details.cache_write_tokens` |
| `reasoning` | `usage.completion_tokens_details.reasoning_tokens` |

Both token totals must be `Count` values in the same report. A valid zero counts as reported. Missing or invalid details contribute zero individually. Without a usable report, all five token counters stay unchanged. Missing usage does not mean zero consumption. Details can overlap the totals; do not add all five fields to estimate consumption.

## Inspect upstream errors

`errors` lists upstream HTTP errors for this UID across all providers in settlement order, oldest first. Each record identifies the termination time, public vprovider and model, HTTP status and received response body as UTF-8 text. Transport failures without an upstream response are not included. Do not assume the body is JSON. Treat the file as sensitive, since an upstream can echo request data.

The proxy keeps the first 65,536 bytes of each received error body and marks longer bodies with `truncated: true`. On write, it removes errors older than 24 hours, then drops the oldest records until the serialized `errors` list fits in 10,000,000 bytes per user. This cap does not apply to the counters. Filter for `timestamp >= now - 86400` when reading an inactive user's file. This history is independent of `daily.start`.

## Use counters for policy, not billing

The proxy attempts to flush pending updates every two seconds. A failed write can delay publication further. A crash can lose buffered updates. Policy changes also take time to reach the proxy, and running generations may complete. See [the policy example](/guides/integrating-business-logic). This is not a hard spending ceiling.
