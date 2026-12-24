---
title: LLM proxy
description: How the optional proxy authenticates workspaces, selects routes, relays responses and publishes usage.
---

Enable `standard/fast` in the [example policy](/api/llm-proxy). DSH shows **Standard** and sends `fast` with a workspace credential. The proxy selects `example/fast`, supplies the gateway credential, relays the response and attributes the attempt to `standard/fast`. Changing gateways need not change the workspace's selection or the user's usage keys.

## Private service and startup

With [managed inference enabled](/guides/deployment), the [controller](/architecture/controller) loads or creates the key before the proxy starts. `shared/token.ts` writes a private, exclusive temporary file, publishes it with a non-replacing hard link, unlinks the temporary name and reads the winner. This avoids adopting a partial key or replacing another initializer's key. Both processes keep their copy in memory. The controller puts only that UID's token and the proxy URL in the workspace environment.

`llm-proxy/src/index.ts` reads the key before listening on private port `8080`. The [reference stack](/architecture/networking) waits for controller health, supplies upstream variables from `llm-proxy.env`, and mounts the registry parent and key directory read-only. The proxy can write the `llm-proxy` configuration subtree for usage, but does not publish policy. Controller policy is hidden from the proxy, and proxy policy is hidden from the controller. Neither the workspace nor the proxy needs the Docker socket.

| Proxy launch setting | Standalone default | Reference stack |
| --- | --- | --- |
| `KEY_PATH` | `/run/cloud-dsh/llm.key` | `/secrets/workspace.key`, matching the issuer |
| `CONFIG_DIR` | `/config/llm-proxy` | `/config/llm-proxy` |
| `ALLOWED_IDS_PATH` | Omitted; no registry check | `/config/allowed_ids` |

The controller attaches the proxy to each workspace network under `llm-proxy`. A missing proxy or failed optional attachment does not block a workspace start. Reconciliation can attach a recovered process. The [workspace image](/architecture/workspace-image) discovers managed models independently of personal settings; its launcher clears both inference variables for build, package and plugin-discovery helpers. Code running in the workspace can still use its bearer. Neither the UI nor the network alias proves identity.

## From discovery to dispatch

`llm-proxy/src/policy.ts` builds separate public profiles and private route maps. Watchers observe the configuration directory and registry parent, including atomic replacements. A ten-second sweep also covers missed events and unavailable directories. The proxy remembers an invalid scope separately from a missing one. Inheriting after a parse error could accidentally grant access. It does not keep serving a last-good entitlement on failure.

`llm-proxy/src/proxy.ts` verifies the canonical token with a constant-time comparison. It filters the catalog by registry membership and scope. The first check avoids accepting a body for a disabled provider. The second closes the gap while the body arrived: a reload may have revoked access or changed the destination. The proxy constructs gateway headers from policy and the verified UID. It never trusts a caller-supplied identity or cached model picker.

## Relay and accounting

The proxy buffers an ordinary successful body for JSON observation. It forwards SSE and HTTP error bodies incrementally, without translating protocols or rewriting response model names. `llm-proxy/src/observe.ts` inspects bounded events and keeps the last usable cumulative report. Error capture retains only a prefix for history. A shared termination guard prevents disconnect, cancellation and end-of-stream from settling the same dispatch twice.

`llm-proxy/src/usage.ts` groups completed attempts by UID. Every two seconds it rereads the existing snapshot, applies that user's batch and replaces the file by rename from a private `<UID>.usage.yml.<UUID>.tmp` sibling. A failed publication leaves the old file and pending batch intact; cleanup of the temporary name is best effort. A final flush follows graceful server shutdown. There is no durable pending queue, cross-process lock or guaranteed crash recovery for unpublished updates.

Only authorized readers should see [usage snapshots](/api/usage). The writer retains upstream error text, which can echo request data, but no dedicated prompt, successful transcript or response header history. Access decisions remain separate from accounting. The proxy implements no pricing, billing or hard quota.

## Evidence and limits

- `shared/token.test.ts` checks the independent credential fixture and invalid key handling. `controller/tests/controller.test.ts` checks provisioning and the network alias. Workspace tests exercise route replacement, withdrawal and the Managed card hook. These checks do not prove every model profile works in the pinned DSH image.
- `llm-proxy/tests/proxy.test.ts` exercises reloads during upload, identity and route selection, SSE before completion, cancellation, large errors, request limits and concurrent flushes. `llm-proxy/tests/usage.test.ts` covers split events, byte budgets, expiry, restart and malformed snapshots. The full `deploy/tests/stack.test.ts` fixture calls discovery and streaming from a workspace and checks the published counters. Verify reporting with each real gateway, including interrupted responses.
- Discovery always advertises the internal alias, even with a custom workspace discovery URL. The workspace checks the API, credential variable, models array and presence of a display name and base URL, not every model field or the origin of the returned URL. The proxy accepts a broader header template language than the admin editor. The panel can display partial usage that the proxy refuses to update.
- Live key rotation, concurrent snapshot writers and counter overflow have no defined recovery protocol. The writer validates safe integers on read but does not check sums before writing. A persistent storage failure can grow the in-memory batch; there is no specified backpressure or loss limit.

## Replacement checklist

- **Deployment and controller:** preserve [service discovery and network attachment](/contracts/docker), [workspace provisioning](/contracts/provisioning), the existing [key and token format](/contracts/inference-auth) and [persistent state](/contracts/persistence). Keep the proxy independently reachable by existing workspaces.
- **Proxy as reader and server:** consume [admission](/contracts/admission), [credentials](/contracts/inference-auth) and [policy from operators or administrators](/contracts/administration). Serve [discovery and completion requests](/contracts/inference) to the existing workspace, including failure and recovery.
- **Proxy as client and writer:** preserve the [gateway exchange](/contracts/inference#relay-and-termination), observe reports and publish [usage](/contracts/usage) for existing readers. Check both directions against the [compatibility scenarios](/contracts/overview).
