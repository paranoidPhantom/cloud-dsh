---
title: Read inference usage
description: Interpret per-model counters, usage periods and upstream error reports.
---

Read `config/llm-proxy/123.usage.yml` to see how many tokens user `123` consumed on `standard/fast`. The proxy owns this file. Do not edit it to reset a limit.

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

## Periods

| Top-level key | Lifetime from first use |
| --- | ---: |
| `hourly` | 3,600 seconds |
| `daily` | 86,400 seconds |
| `weekly` | 604,800 seconds |
| `monthly` | 2,592,000 seconds (30 days) |
| `allTime` | Never expires |

Each finite bucket has its own `start` in Unix seconds. It expires when `now >= start + lifetime`. The proxy replaces expired buckets on the next applicable write instead of retaining history. `allTime` has the same `vproviders` structure but no reset time.

Read counters at `<period>.vproviders.<vprovider>.<model>`. Keys use the public IDs, not the upstream's model name. `requests` counts requests. `input` and `output` are token totals. `cacheRead`, `cacheWrite` and `reasoning` record additional details where reported. These may overlap the totals; do not add all five fields to estimate consumption.

## Inspect upstream errors

`errors` records upstream HTTP errors across all providers. Each record identifies the time, public vprovider and model, HTTP status and raw response body as text. Transport failures without an upstream response are not included. Do not assume the body is JSON. Treat the file as sensitive, since an upstream can echo request data.

The proxy retains at most 64 KiB of each body and marks shortened records with `truncated: true`. On write, the proxy removes errors older than 24 hours, then drops the oldest records until the serialized `errors` list fits in 10,000,000 bytes per user. This cap does not apply to the counters. Filter by `timestamp` when reading an inactive user's file. This history is independent of `daily.start`.

## Use counters for policy, not billing

Writes can lag by a few seconds. A crash can lose buffered updates. Policy changes also take time to reach the proxy, and running generations may complete. See [the policy example](/guides/integrating-business-logic). This is not a hard spending ceiling.

Count each dispatched attempt once at termination, including upstream errors, transport failures and cancellations. Discovery and local rejections do not count. Use the last valid cumulative usage report, never the sum of repeated stream reports. Without a usable report, increment `missingUsage` and leave token counters unchanged. Missing usage does not mean zero consumption.
