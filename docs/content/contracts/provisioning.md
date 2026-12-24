---
title: Workspace provisioning
description: Launch one workspace image with the right storage, environment, networking and first-home behavior.
---

A first visit by `123` needs no scoped policy. The controller MUST check [admission](/contracts/admission), resolve [configuration](/contracts/configuration), prepare storage and connect the [workspace network](/contracts/docker) before starting the image. An existing compatible stopped workspace uses the same inputs on restart.

## Launch boundary

The image MUST start from its default entry point without a controller-supplied command or an interactive terminal. It MUST serve the [workspace HTTP and WebSocket interface](/contracts/workspace-http) on port `3080` of its private network. It does not publish a host port. No public sign-in secret, upstream key, Docker socket or administrative directory belongs in this environment.

| Environment passed by controller | Required value |
| --- | --- |
| `DSH_PUBLIC_URL` | Public absolute browser URL, e.g. `https://dsh.example.com`. Use the origin and host, including a nondefault port, for browser requests. |
| `CLOUD_DSH_LLM_TOKEN` | Only with proxy integration: [credential for this UID](/contracts/inference-auth) |
| `CLOUD_DSH_LLM_URL` | With that credential: `http://llm-proxy:8080` |

Provide either both inference variables or neither. Missing inference service availability MUST NOT prevent DSH startup. No separate UID environment variable is required. Image-internal variables are not controller inputs.

## Directory mounts

The controller MUST create per-user directories on case-sensitive storage. Resolve the host roots from the controller's `/users` and `/runtime` bind sources; append the exact UID and subtree, not a path relative to the Engine client. Mount **directories**, so a rename into a watched directory becomes visible. Example for `123`:

| Controller path | Workspace target | Workspace access and contents |
| --- | --- | --- |
| `/users/123/workspace` | `/home/node` | Read/write user files and initial working directory |
| `/users/123/dsh-config` | `/dsh-home` | Read/write persistent DSH home, initially empty |
| `/users/123/cache` | `/core-cache` | Read/write disposable compiled artifacts |
| `/runtime/123/inputs` | `/etc/cloud-dsh` | Read-only resolved policy, patches and sleep claim |
| `/runtime/123/reports` | `/run/cloud-dsh` | Read/write presence and sleep acknowledgement |

The reference image runs as UID/GID `1000:1000`. New writable directories MUST be writable by this account. The root controller sets ownership on creation only. Do not recursively change existing ownership. Keep inputs controller-owned and readable. Reject a non-directory in place of a required directory. The controller also creates `/state/123` privately. None of `/state`, `/routes`, parent user trees or other users' data may be exposed.

## Startup and return

1. A visit, a scoped permanent setting, effective permanent policy with an existing home directory, or a due [saved wake](/contracts/sleep) can start a stopped workspace. Discovery of membership alone cannot. Publish configuration before start. Remove old `sleep.json` on observed stop and old `presence.json` and `sleep-ack.json` before start.
2. The workspace MUST signal [startup](/contracts/presence) while initializing. If `/dsh-home` is empty, create `.cloud-initialized` before attempting `defaultPlugins` in list order for the web profile. Failure of an individual plugin is best-effort: continue. Any nonempty home, including just the marker, suppresses reinstallation. A crash after marking can therefore leave some starters uninstalled. Removing a starter later is not undone by a wake.
3. Use the existing DSH home and administrative patch layers. An empty or incompatible cache MUST NOT require deletion of user data. Allow probes during startup. The controller MUST check [both routing stages](/contracts/routing) instead of assuming readiness from a successful start.
4. On an in-place core change, the container can remain running with temporarily unavailable HTTP. On negotiated [sleep](/contracts/sleep), exit the container, retaining user files. An unexpected exit alone is not a permanent restart policy. Reevaluate the same start triggers; a still-queued wake can retry. A newer image takes effect on the next applicable start, not by interrupting a running user.

## Compatibility scenarios

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| PROV-01 | Cold admitted user, no proxy | Open DSH and inspect the created container | Only that user's five binds with specified modes, public URL set, neither managed variable present; browser eventually reaches DSH |
| PROV-02 | Empty DSH home, failing starter followed by installable starter | Wake, uninstall successful starter, stop and wake again | First failure does not block startup or second attempt; marker persists and uninstall survives |
| PROV-03 | Existing nonempty home without marker | Add starter policy, then wake | Existing profile preserved, no starter initialization |
| PROV-04 | Stopped workspace with old reports and claim | Start an image fixture that delays its first report | No stale report or claim available at launch; new input policy readable but cannot be overwritten by workspace |
| PROV-05 | Proxy enabled, proxy service temporarily absent | Wake, then restore proxy | Workspace starts with credential pair; managed inference can recover without a new home |
| PROV-06 | Ready workspace, no permanent policy, saved wake or queued visit | Let container exit unexpectedly, then visit | No unconditional restart; visit starts one workspace with preserved files |
