---
title: Usage settlement and publication
description: Turn dispatched attempts into per-user snapshots that survive retries, restarts and proxy replacement.
---

To check a reader, finish one `standard/fast` request for `123` with this upstream response:

```json
{"model":"example/fast","usage":{"prompt_tokens":26,"completion_tokens":12,"prompt_tokens_details":{"cached_tokens":18,"cache_write_tokens":5},"completion_tokens_details":{"reasoning_tokens":6}}}
```

After the first successful flush, read `config/llm-proxy/123.usage.yml`. With no prior usage, each of the five periods contains this entry at `vproviders.standard.fast`:

```json
{"requests":1,"missingUsage":0,"input":26,"output":12,"cacheRead":18,"cacheWrite":5,"reasoning":6}
```

The [usage API](/api/usage) defines the normative file schema, field types, counter mapping, periods, expiry and retention. This [contract](/contracts/overview) covers the upstream report, settlement, publication and recovery. The proxy is the only writer. Authorized business logic and [administration](/contracts/administration) read snapshots. The workspace has no usage mount or reset operation.

## Settle a dispatch

1. Capture the [verified UID](/contracts/inference-auth), public provider ID and public model alias selected at [dispatch](/contracts/inference#decide-at-dispatch). Preserve these labels through policy changes, removal, revocation and response model changes. Discovery, local rejection and cancellation before dispatch MUST NOT contribute.
2. Observe reports as below. Settle each dispatched attempt once when it ends: completed body, bodyless response, transport or read failure, cancellation or disconnect. A failed connection after dispatch counts. A cancellation racing an end or error MUST NOT add another attempt. Do not wait for `[DONE]` or count individual stream chunks as attempts.
3. Timestamp the outcome at termination in whole Unix seconds, not at request start or file publication. Apply pending outcomes in settlement order for each UID. For each [period](/api/usage#periods), initialize an absent or expired bucket at this timestamp before adding the outcome. Replace the whole expired bucket, not just the active model. `allTime` never expires.
4. Apply the [counter rules](/api/usage#interpret-counters) once to each bucket. Append an error record only for an upstream HTTP `400`–`599`, even if it also supplied usage. Do not record local `502` as an upstream error. Actual upstream `502` counts as one.

This is per-attempt accounting within a live writer. It is not request deduplication or a durable exactly-once guarantee across crashes.

## Recognize upstream reports

Look for a top-level `usage` in a JSON document. Apply the [required pair and optional details](/api/usage#interpret-counters) from **one** report. Ignore `total_tokens`, unrelated vendor fields and invalid documents. Do not coerce strings, add partial reports together or estimate consumption from the transcript.

| [Relay result](/contracts/inference#relay-and-termination) | Candidate document |
| --- | --- |
| Ordinary response below `400` | Entire received body as UTF-8 JSON. No completed body means no report. |
| SSE below `400` | Each eligible, complete event's combined data. Keep the last valid cumulative report, even across later invalid events or cancellation. |
| Upstream HTTP error | Parse only the retained UTF-8 error text as one JSON document, regardless of media type. An error can report valid usage. |
| No upstream response | No report. Count one attempt with missing usage. |

For SSE, observe the original bytes without delaying delivery until the response completes:

- Handle arbitrary chunk boundaries, including split UTF-8 and CRLF. Recognize LF, CR and CRLF as line endings. A blank line ends an event. Ignore an unterminated event at end of stream.
- Inspect at most 1,048,576 bytes **per event**, counting all field and comment lines and their line endings, including both CRLF bytes, but excluding the terminating blank line. If larger, skip observation for that event only. Resume after its delimiter. Forward the whole event regardless.
- Decode eligible events as UTF-8. Take each line beginning exactly `data:`, remove that prefix and join the remaining strings in order with LF. Ignore comments and other fields. Empty data, trimmed `[DONE]`, invalid JSON, `null` usage or an invalid required pair MUST NOT erase an earlier valid report.

For example, the first two data lines below form **one** report. A disconnect after the second event still contributes `input: 3`, `output: 1`, `missingUsage: 0`:

```text
: heartbeat
data: {"usage":
data: {"prompt_tokens":3,"completion_tokens":1}}

data: {"usage":null}

```

## Error history

Apply [the history limits](/api/usage#inspect-upstream-errors) independently of period rollover. Retain the received prefix before UTF-8 decoding. For an over-limit body, omit an incomplete final code point at the cut and set `truncated: true`. Exactly 65,536 received bytes do not trigger that flag. Interrupted reads can leave only a prefix; absence of `truncated` does not prove completion. Never store request bodies, successful transcripts or response headers as history. An upstream error can itself contain sensitive data.

At flush time, retain the newest contiguous suffix of `errors` within both limits, preserving settlement order. Stop at the first older or over-budget entry when scanning backwards. An entry exactly 86,400 seconds old is still eligible. Measure the compact JSON array in UTF-8 bytes, including brackets, commas, quotes and escaped characters, excluding the enclosing document and final newline. Preserve counters even if the entire history is dropped.

## Publish and recover

Use the [case-sensitive persistent directory](/contracts/persistence) selected for [proxy policy](/contracts/inference#publish-and-select-policy). Publish only for UIDs with pending settlements. The proxy MUST keep concurrent settlements for a UID consistent and isolate publication failures by UID. There is no multi-writer merge protocol.

1. Attempt publication periodically and flush pending work on graceful close. The reference service uses a two-second interval. On `SIGINT` or `SIGTERM` it stops accepting new requests, waits for the server to stop, then attempts its final flush. Idle files need not be rewritten to reflect expiry.
2. Read the current `<UID>.usage.yml` before applying the batch. Only file absence starts empty history. Accept existing [complete snapshots](/api/usage#snapshot-schema). The reference reader parses a file beginning with `{` as JSON, otherwise as YAML. A partial document, wrong field type, missing required field or forbidden `allTime.start` is invalid, even if a display client can read some fields.
3. Apply the pending outcomes and prune history. Publish a complete private snapshot in the [API format](/api/usage#snapshot-schema) by atomic rename over the destination. Create the temporary file exclusively in the same directory with mode `0600`. Readers MUST see a complete old or new document, never an in-place update. Only published filenames count as state.
4. Clear the batch only on success. On read, parse, validation, write or rename failure, preserve the existing snapshot, retain that UID's pending outcomes in memory and retry on subsequent flushes. Keep serving requests. After external repair, reload the repaired file and apply the pending outcomes once. Deletion counts as absence and loses previously persisted totals. A crash or unsuccessful final flush can lose pending work.

Readers MUST apply expiry at read time, including when the user is inactive. Distinguish no published data from unreadable or invalid data. A reader's ability to display a partial file does not make it valid writer input. A policy change based on lagging usage only affects [future authorization](/contracts/inference); it cannot enforce a hard spending ceiling.

## Compatibility scenarios

Use the [external setup](/contracts/overview#running-a-scenario-from-outside) with a recording gateway. Observe the file after publication. For time boundaries, seed a complete snapshot before starting the writer and use observed termination times or a reader evaluating the stated timestamp. Use plain fixture files, not service internals.

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| USAGE-01 | No snapshot, admitted UID | Discover, send a rejected alias, then finish the opening example | Only the dispatch contributes. One complete private snapshot has the example counters in all five periods and `errors: []`. |
| USAGE-02 | Fresh model | Return a report with both totals zero and negative cache detail, then one with a string total | Two requests, one missing report and all token totals zero. |
| USAGE-03 | SSE gateway | Send a valid report, split the multiline example across bytes with CRLF and UTF-8 text, repeat its report, then send malformed data and `[DONE]` | One request, input 3 and output 1. No double count or erasure. |
| USAGE-04 | SSE gateway | Pad an event with comments and CRLF beyond 1 MiB, then send a valid small event and an unterminated report | Client gets all bytes. Only the complete small event contributes. |
| USAGE-05 | Two active streams | Cancel one before a report and the other after a complete report, without `[DONE]` | Two requests, one missing report, only the second's token counts and no HTTP error records. |
| USAGE-06 | Reachable gateway, then refused connection | Serve HTTP `502` with the opening JSON body, then trigger a local `502` | Two attempts, one missing report. One upstream error with body and status; opening token counts retained. |
| USAGE-07 | Two aliases in a finite bucket starting at `t` | Finish a request on one alias at `t + lifetime` after starting it earlier; repeat independently for each finite period | Expired period contains only the new attempt and starts at termination. `allTime` retains both aliases. A reader at the boundary treats the old bucket as expired even before publication. |
| USAGE-08 | Gateway returns two errors | Send 65,536 bytes, then 65,535 ASCII bytes followed by `é` | Both responses arrive intact. Only the second history entry is flagged; its body ends before the split character. |
| USAGE-09 | Dated errors, unexpired daily bucket | Read at exactly 24 hours and one second later, then trigger a later flush | Entry eligible at equality, excluded one second later and pruned on write. Daily rollover is not required. |
| USAGE-10 | Hundreds of large multibyte or escaped error bodies within 24 hours | Finish enough attempts to exceed 10,000,000 serialized array bytes | Newest suffix fits. Prepending the next older entry exceeds the cap. Every attempt remains in counters. |
| USAGE-11 | Malformed `123.usage.yml`, healthy `456` | Finish requests for both UIDs, wait for `456` to publish, then restore a complete snapshot for `123` | Broken file unchanged until repair. Other UID publishes. Next successful flush adds pending attempts once to restored totals. |
| USAGE-12 | Existing valid snapshot for `standard/fast` | Finish five simultaneous requests for that model, close gracefully, restart and finish one more | Every observed snapshot parses. Persisted `allTime.vproviders.standard.fast.requests` increases by five, then six relative to the original. |
| USAGE-13 | Valid existing snapshot; make publication fail for this UID without disabling policy reads | Finish a request, confirm another UID publishes, then restore write access | Old snapshot remains intact during failure. The first UID's pending attempt appears once after recovery without another request. |

## Replacement checklist

- **Gateway and proxy observer:** verify the exact report shape, incremental SSE, error-body handling, cancellation and missing reports with each supported upstream.
- **Proxy writer:** take over the existing directory with one writer, preserve counters, timestamps, aliases, permissions and history, and recover from a malformed file without overwriting it.
- **Policy or admin reader:** accept actual emitted bytes, apply independent expiry rules without waiting for writes, restrict access to raw errors and preserve the [administration boundary](/contracts/administration). Never reset a period by editing the file.
