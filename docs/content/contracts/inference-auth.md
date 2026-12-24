---
title: Inference credentials
description: Share a deployment key between issuer and verifier and identify a workspace on each managed request.
---

To replace the controller, keep the deployment key. Start a workspace for `123` and send `GET /vproviders` with its `Authorization: Bearer <workspace-token>` header. The existing proxy must recognize the same UID without a new account, login or token registration.

This [boundary](/contracts/overview) connects the **controller** (issuer), **workspace** (bearer) and **proxy** (verifier). The [browser identity](/contracts/identity) supplies the UID for [provisioning](/contracts/provisioning). Browser credentials do not authenticate this exchange.

## Key ownership and lifetime

| Participant | Input and responsibility |
| --- | --- |
| Controller | An omitted or empty `LLM_PROXY_SERVICE` disables integration. Otherwise initialize or load `KEY_PATH` (default `/secrets/workspace.key`) before issuing credentials. |
| Proxy | Read `KEY_PATH` at startup (standalone default `/run/cloud-dsh/llm.key`). The file MUST be available read-only. Never create or repair it. |
| Reference deployment | Both paths point to the same persistent `secrets/workspace.key` at `/secrets/workspace.key`. Only the controller has write access to that mount. |
| Workspace | Receive only `CLOUD_DSH_LLM_TOKEN` and `CLOUD_DSH_LLM_URL=http://llm-proxy:8080` for this integration. No deployment key, upstream credentials or proxy configuration mount. Omit both variables when disabled. |

The key MUST contain exactly 32 raw bytes, without text encoding or an appended newline. Only an absent key permits creation. The issuer MUST publish 32 cryptographically random bytes privately (file mode `0600`) and atomically without replacing a concurrent winner. A losing initializer MUST read and use the published key. Missing parent directories, read failures other than absence, failed publication with no winner and wrong lengths are startup errors. Never silently replace an unreadable or invalid key. A missing key is also a startup error for the verifier.

Preserve the key on restart and [replacement](/contracts/persistence). The reference services load it once per process. Changing the file does not update running services or a running workspace's environment. With the integration enabled, an unavailable proxy process does not prevent the controller from issuing a token or starting DSH.

## Version 1 wire format

1. Use the exact [canonical UID](/api/conventions#identify-users-consistently), including case. Reject invalid identities, including `global`. Never normalize, escape or hash the UID for this protocol.
2. Compute the full HMAC-SHA256 over the UTF-8 bytes of `cloud-dsh:llm:v1:<uid>` using the raw key. Replace `<uid>` with the UID, without brackets, quotes, terminator or newline.
3. Encode all 32 result bytes as unpadded base64url. The signature is exactly 43 characters from `A–Z`, `a–z`, `0–9`, `-` and `_`. Join the literal `v1`, UID and signature with ASCII periods: `v1.<uid>.<signature>`.
4. On both [managed endpoints](/api/llm-proxy#workspace-requests), send one `Authorization` value: case-insensitive `Bearer`, one ASCII space, then the case-sensitive token. No trailing fields, alternate encodings or padding. The verifier MUST check syntax, version, canonical UID and signature length, then compare against the expected canonical token in constant time. It MUST NOT use the claimed UID for authorization, routing or accounting before verification.

Interoperability fixture (test key only):

```text
key: 32 bytes each equal to 0x00
UID: User_7
message: cloud-dsh:llm:v1:User_7
Authorization: Bearer v1.User_7.xhwsrv0xGAkyvwmvd7WzOIAiiOjAt_ksByRPMaey1SY
```

## Authentication is not a grant

An absent or invalid credential MUST produce `401` before admission or provider lookup. A valid token has no embedded expiry, session, model grant or container ID. It identifies that UID under that deployment key, including across recreation. Workspace code can read its own bearer. Neither network membership, a caller-supplied identity header nor a cached discovery response grants access.

The proxy MUST apply [admission](/contracts/admission) and [provider policy](/contracts/inference) to discovery and dispatch. A configured registry that excludes the UID yields `403`; an unavailable or invalid registry yields `503`. With no registry configured, login revocation alone cannot invalidate a token. Re-admission under the same key makes a previously issued token usable again subject to policy. Version 1 defines no live key rotation, overlap window or individual credential revocation protocol.

## Compatibility scenarios

Use the [black-box setup](/contracts/overview#running-a-scenario-from-outside) and the [example catalog](/api/llm-proxy). Observe key files on the deployment host, environment and mounts through the container boundary, and results over HTTP. Use disposable keys only.

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| AUTHKEY-01 | Disabled integration, no key | Start a workspace | No key created and neither inference variable injected. DSH starts. |
| AUTHKEY-02 | Enabled, writable empty key directory, proxy stopped | Start the controller and a workspace, then start the proxy | One private 32-byte key exists. Workspace has its own token and URL but no key mount. Discovery succeeds after attachment. |
| AUTHKEY-03 | Two enabled issuers share an initially absent key and otherwise isolated resources | Start both, issue for the same UID and restart one | Both credentials match and work with the published key. Restart preserves the bytes. |
| AUTHKEY-04 | Missing key, then a 31-byte key, then an unreadable key | Start verifier alone for each case and enabled issuer for both existing files | Startup fails in each tested case. No missing key created by verifier; existing contents preserved. |
| AUTHKEY-05 | Fixture key and admitted `User_7` | Provision that UID and send the fixture header to discovery | Issued token matches exactly; `200` with the authorized catalog. |
| AUTHKEY-06 | Fixture setup | Omit header, change UID case, version or key, append padding or an extra segment, or shorten signature; try both endpoints | Each returns `401`, with no upstream dispatch or usage. A valid control request still succeeds. |
| AUTHKEY-07 | Independent proxy client with token for `123`, known provider, caller header naming `456` | Dispatch, remove `123` from registry, then invalidate registry, then restore `123`; retry after each reload | Gateway sees `123` first. Same bearer then gets `403`, `503`, then access again. |

## Replacement checklist

- **Issuer:** retain the existing key, disabled mode and [workspace environment](/contracts/provisioning). Verify new tokens against the existing proxy and the fixture.
- **Bearer:** use the provisioned token for discovery and completions. Preserve personal providers when the integration is absent or denied.
- **Verifier:** accept existing workspace tokens without reissuance, reject noncanonical values, and recheck registry and policy independently of login. Keep the key private across [network changes](/architecture/networking).
