---
title: System architecture
description: Trace a browser request from sign-in to a running workspace.
---

Follow a first visit. A user signs in, an empty workspace starts, and DSH opens. No policy application, inference credentials or user configuration files are needed. Enabling managed inference adds a second path for model requests; it does not change how the browser reaches DSH.

```text
Browser ── L1 Traefik ── auth-proxy ── L2 Traefik ── ready workspace
                                         │                  │
                                    wake request            └── optional llm-proxy ── upstreams
                                         │
                                     controller ── Docker socket
```

The controller publishes routes for L2. It handles cold starts, not normal DSH traffic. A workspace reports presence to the controller through isolated files. A policy writer uses the [public file interfaces](/api/conventions); it needs neither Docker access nor imports from the services.

## Ownership

- **[Ingress, authentication and routing](/architecture/networking)** terminate TLS, establish the verified UID and select a workspace. The controller alone needs the Docker socket. L2 reads a route file instead of discovering containers directly.
- **[Controller](/architecture/controller)** reconciles policy, storage, containers, networks, readiness and wake deadlines. It serves the waiting page while there is no direct route.
- **[Workspace image](/architecture/workspace-image)** runs DSH and its tools. The launcher can replace a [compiled core](/architecture/compilation) inside the same container. Built-in [bookkeeping](/architecture/bookkeeping) reports activity; the controller decides when to sleep.
- **[LLM proxy](/architecture/llm-proxy)** owns the managed catalog, upstream credentials, per-request authorization, streaming and usage. A stale model picker cannot authorize a request.
- **[Admin panel](/architecture/admin-panel)** and its [MCP interface](/architecture/admin-mcp) let an administrator edit policy independently of the [core image release](/guides/distribution). The core does not depend on these interfaces or on a particular plan or billing system.

## Where a change takes effect

For example, admitting `123` allows access but does not normally launch DSH. A scoped permanent policy can do that without a visit. Once running, the workspace sees resolved policy through a read-only directory, not the administrative tree. The controller tracks only the next scheduled execution; DSH retains the task and decides what to run.

Changing managed model access does not require recompiling DSH. The proxy uses its own policy and verifies the workspace credential. Revocation affects several independent readers; it is not a distributed transaction. See [admission](/contracts/admission) and [storage and recovery](/architecture/storage).

## Replacement checklist

Use the [service map](/contracts/overview) to find both ends of each boundary. Preserve [identity](/contracts/identity), [state continuity](/contracts/persistence) and [resource ownership](/contracts/docker) across a cutover. The implementation choices on these pages are not additional conformance tests.

## What existing checks cover

The core test suite includes policy and identity checks, controller tests with Engine and HTTP doubles, workspace hook and lifecycle tests, and proxy stream and usage tests. The product has separate admin, OAuth, MCP and Compose tests. These are not a service-independent conformance suite.

The image workflow builds Linux amd64 candidates. Its opt-in stack test uses fixture sign-in and checks cold navigation, DSH events, client presence, mounts, routing and revocation. Full mode adds a second UID, managed streaming, usage and invalid-registry recovery. The workflow runs smoke mode on pull requests and adds full mode on master pushes and published releases. This does not establish real Telegram or third-party MCP client compatibility, or exercise every sleep race and compiled-core transition.
