---
title: LLM proxy internals
description: Authenticate workspaces, enforce provider policy and record usage during streaming.
---

For a request to `standard/fast`, the workspace supplies its own token and the public alias. The proxy decides who sent it, whether the request is allowed and where to send it. The workspace never receives the upstream credential.

## Identity and dispatch

The controller atomically initializes a persistent 32-byte random deployment key once when absent. Mount the key read-only in the proxy, never in workspaces. Give each workspace its own `CLOUD_DSH_LLM_TOKEN` as `v1.<uid>.<signature>`. The signature is the full HMAC-SHA256 of the UTF-8 string `cloud-dsh:llm:v1:<uid>`, encoded as unpadded base64url. Require the exact version, canonical UID, encoding and signature length. Compare signatures in constant time.

Verify the token before using its identity. Consult the [access registry](/api/conventions#admit-or-revoke-a-user) and the active [provider policy](/api/llm-proxy). Apply both to discovery and dispatch. A valid token does not exempt a revoked user. Recheck queued work before forwarding; do not depend on the client's discovery result.

Keep validated policy snapshots in memory. Watch the configuration directories and periodically reconcile. A malformed scoped file must not silently turn into an absent override. Isolate that failure to its UID. Publish only public provider metadata to DSH.

## Relay and account

Resolve the upstream and replace the public model alias for dispatch. Construct upstream authorization and identity headers from trusted configuration and the verified UID. Relay ordinary and streamed Chat Completions without translating protocols. Observe usage without buffering an entire successful stream.

Collect reported counters by **public** vprovider and model. Keep updates for each user consistent across concurrent generations. Batch writes briefly and publish complete [usage snapshots](/api/usage) atomically. Retain upstream response bodies for errors, not prompts, successful transcripts or response headers. Restrict usage files to the proxy and authorized business logic.

Request streaming usage and verify reporting against supported upstreams, including interrupted responses. Preserve response model names. Flush usage every two seconds and preserve malformed existing snapshots instead of overwriting them. Follow the [usage contract](/api/usage#use-counters-for-policy-not-billing).
