---
title: Rewrite architecture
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

- **[Controller](/implementation/controller):** reconcile containers, persistence, isolated networks, readiness, routes, scheduling and configuration. Absorb the dedicated wake service. Do not proxy hot workspace traffic.
- **[Workspace image](/implementation/workspace-image):** provide DSH, its tools, the launcher, [AOT compiler](/implementation/compilation) and built-in [bookkeeping](/implementation/bookkeeping). Manage core replacement without restarting the container.
- **[LLM proxy](/implementation/llm-proxy):** own the managed catalog, upstream credentials, per-request authorization, streaming and usage. Never rely on the DSH UI to enforce access.
- **[Reference deployment](/implementation/deployment):** connect replaceable ingress and OIDC authentication to these components on one Docker host. Route `/admin/` to the [admin panel](/implementation/deployment#admin-panel), a separate policy writer. [Distribute](/implementation/distribution) the images independently.

Use Bun and TypeScript for project code. Preserve required third-party tooling. Keep the specifications independent of product plans, payment systems and administration interfaces.

## What not to port

Do not recreate Dozzle, a separate wake container, Browser Preview, browser streaming, per-chat profiles, browser eviction, persistent Chrome state or a Node fallback for DSH. Keep Chrome and its MCP tools. Avoid a replacement Cordis format, custom scheduling engine, protocol translation, quota engine or distributed orchestration.
