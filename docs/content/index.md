---
title: cloud-dsh rewrite specification
description: Configure persistent DeepSeek Harness workspaces and understand how the controller, workspace image and optional inference proxy work together.
---

::u-container{class="max-w-4xl py-10"}
# cloud-dsh rewrite specification

cloud-dsh hosts a persistent DeepSeek Harness (DSH) workspace for each authenticated user. An operator can offer shared models, keep selected workspaces running, or connect a policy application without modifying DSH.

**Draft, not a deployment manual.** These pages describe the rewrite. An [admin panel](/implementation/deployment#admin-panel) can run separately. The examples below also work with hand-written files.

## Configure a workspace

| Task | Start here |
| --- | --- |
| Identify a user and publish an override | [File conventions](/api/conventions) |
| Keep a workspace awake or install starter plugins | [Controller](/api/controller) |
| Supply DSH defaults that users can change | [Cordis patches](/api/cordis) |
| Offer a shared model or withdraw access | [Managed inference](/api/llm-proxy) |
| Read a user's counters and upstream errors | [Usage](/api/usage) |
| Show a plan or limit inside DSH | [Workspace integration](/api/workspace) |
| Connect an MCP client to the admin panel | [Admin MCP](/api/admin-mcp) |

The API pages own the external contract. Start with the [business logic example](/guides/integrating-business-logic) to see how the files work together.

## Build the platform

Read [architecture](/implementation/architecture) first. Then follow the lifecycle through the [controller](/implementation/controller), [workspace image](/implementation/workspace-image), [bookkeeping](/implementation/bookkeeping) and [core replacement](/implementation/compilation). The [LLM proxy](/implementation/llm-proxy) is optional. [Deployment](/implementation/deployment) and [distribution](/implementation/distribution) cover the reference stack and private images.

The optional admin panel implements the [Admin MCP transport and authorization](/implementation/admin-mcp) separately from the core services.

## Verification gates

- Check [registry failures and revocation](/api/conventions#admit-or-revoke-a-user) across authentication, routing and inference.
- Verify Cordis order, provider integration and hidden bookkeeping against the pinned DSH `0.3.0-rc.4` image, not just upstream documentation.
- Check [usage](/api/usage) against interrupted generations and unusually large error bodies.
- Exercise [sleep claims](/implementation/bookkeeping) and [cached core replacement](/implementation/compilation) with real clients and scheduled work.

The implementation pages describe the target design. Check the corresponding tests before relying on a feature in a deployment.
::
