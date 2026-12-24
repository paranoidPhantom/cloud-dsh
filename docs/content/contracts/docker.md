---
title: Docker ownership and recovery
description: Recognize installed resources, reconnect peers and reuse or replace stopped containers without losing a home.
---

After a controller replacement, an existing workspace for project `test` and user `123` can still be running. Reconcile it by project, kind and exact UID. Creating a second workspace because the new controller has no in-memory record is incompatible.

## Discovery and trust

Only the controller has access to the trusted Engine. The reference endpoint is `/var/run/docker.sock`, HTTP API `/v1.44`. Compatible controllers MUST produce the same inspectable resources and recover existing ones; particular client libraries, event subscriptions and request sequences are not required. The controller needs the configured local image and its own [mount sources](/contracts/provisioning). A missing image is not a request to pull one.

Discover running services using `com.docker.compose.project` equal to the configured project and `com.docker.compose.service` equal to the configured service name (defaults `controller`, `workspace-router`, optional `llm-proxy`). The reference requires exactly one inspectable controller; missing or ambiguous controller discovery fails inventory. An unavailable or ambiguous router or proxy is not selected for attachment. Router absence prevents successful probes. Proxy absence alone does not prevent workspace startup.

Enumerate **all** managed containers, including stopped ones, and networks. Trust these labels only within the operator-controlled Engine:

| Label | Container | Network |
| --- | --- | --- |
| `cloud-dsh.project` | Exact project string, e.g. `test` | Same |
| `cloud-dsh.user` | Valid case-sensitive [UID](/api/conventions#identify-users-consistently), e.g. `123` | Same |
| `cloud-dsh.kind` | `workspace` | `network` |
| `cloud-dsh.spec` | Lowercase hexadecimal creation signature below | Not required |

Only matching project, UID and kind establish ownership. Never adopt or delete a resource by name alone. The supported inventory has at most one resource of each kind per project and UID. Duplicate matching labels are an operator conflict; selection and automatic repair are unspecified.

## Network and name

Both reference names are `dsh-` followed by the first 40 lowercase hex digits of SHA-256 over UTF-8 `project:UID`. For `test:123` this is `dsh-76734be06e3eaa967fa82746bac47e9621f291a5`. This keeps case-distinct identities distinct under DNS case folding. Preserve resolvability of existing names: the controller derives [route targets](/contracts/routing) without looking up an arbitrary container name.

Create a separate bridge for each UID. The workspace joins only that bridge. Attach the router and, if enabled and available, proxy; the proxy MUST resolve as `llm-proxy` on that bridge. Compare peer attachments by network ID. Reattach missing peers during reconciliation of running workspaces. Router attachment errors block that candidate; proxy connection errors are nonfatal. A running workspace missing its managed network cannot be routed normally. Do not substitute another user's network.

## Stopped container interchange

For compatibility with an existing controller, the label `cloud-dsh.spec` is the lowercase hexadecimal SHA-256 of UTF-8 compact JSON for `[networkId,body]`. The signature is a change detector, **not** an authorization token. The exact serialization matters for reuse by a different controller. This example shows key order; remove formatting whitespace and substitute actual IDs, paths and values. Use standard JSON string escaping, without escaping `/` or ordinary non-ASCII characters.

```json
["network-id",{
  "Image":"sha256:local-image-id",
  "Env":["DSH_PUBLIC_URL=https://dsh.example.com"],
  "HostConfig":{
    "NetworkMode":"dsh-76734be06e3eaa967fa82746bac47e9621f291a5",
    "Mounts":[
      {"Type":"bind","Source":"/srv/users/123/workspace","Target":"/home/node","ReadOnly":false},
      {"Type":"bind","Source":"/srv/users/123/dsh-config","Target":"/dsh-home","ReadOnly":false},
      {"Type":"bind","Source":"/srv/users/123/cache","Target":"/core-cache","ReadOnly":false},
      {"Type":"bind","Source":"/srv/runtime/123/inputs","Target":"/etc/cloud-dsh","ReadOnly":true},
      {"Type":"bind","Source":"/srv/runtime/123/reports","Target":"/run/cloud-dsh","ReadOnly":false}
    ]
  }
}]
```

`Image` is the inspected local image ID, not its tag. `NetworkMode` is the actual network name. With managed inference append `CLOUD_DSH_LLM_TOKEN=<credential>` and `CLOUD_DSH_LLM_URL=http://llm-proxy:8080` to `Env` in that order. Labels and the container name are not included. Do not log the credential-bearing input.

## Lifecycle and failure

- On an eligible [start](/contracts/provisioning), resolve the image, ensure the bridge and peer connections, and reuse a `created` or `exited` container with the matching specification. Replace a stopped container with missing or different signature, keeping its storage. Create by name with the ownership labels, then start. Other non-running states are not startable through this path.
- Adopt a `running` container without applying a changed image, environment or mounts until the next start. Continue to verify [readiness](/contracts/routing). A core restart is not a container exit.
- Inventory or Engine operations may fail after partially changing resources. Reinspect and reconcile after recovery, even when events were missed. A retry MUST NOT create duplicates or discard a home. A failed inventory does not imply all resources disappeared.
- On [revocation](/contracts/admission), force-remove the managed container, disconnect attached known router and proxy peers, then delete the managed bridge. Retry incomplete cleanup on subsequent inventories. Unknown attachments can delay network deletion; do not remove unrelated containers. Sleep, in contrast, leaves stopped resources reusable.

## Compatibility scenarios

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| DOCKER-01 | Running managed workspace and similarly labeled foreign project | Replace controller using same project and binds | Original container ID and UID route recover; foreign project untouched |
| DOCKER-02 | Compatible stopped workspace | Wake twice concurrently | Same container ID starts once with the same network |
| DOCKER-03 | Running workspace with a new image available under the configured tag | Reconcile, then stop and wake | Running ID unchanged until stop; replacement uses new image ID and old home |
| DOCKER-04 | Router or proxy replaced and not on workspace bridge | Allow reconciliation | Replacement peer attaches to existing bridge; proxy available by alias; no extra workspace |
| DOCKER-05 | Missing local image, admitted cold visit | Restore image while wake queued | No false readiness; one workspace starts after recovery |
| DOCKER-06 | Owned network left after container removal, user revoked | Restart controller | Known peers detached and orphan bridge removed; unrelated resources remain |
| DOCKER-07 | Existing bridge, stopped container missing its specification label | Wake | Stopped container replaced; same user storage and existing bridge used |
