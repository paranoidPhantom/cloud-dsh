---
title: cloud-dsh
description: Run persistent DeepSeek Harness workspaces, manage access and replace services using documented interfaces.
---

::u-container{class="max-w-4xl py-10"}
# cloud-dsh

cloud-dsh hosts a persistent DeepSeek Harness (DSH) workspace for each authenticated user. An operator can offer shared models, keep selected workspaces running, or connect a policy application without modifying DSH.

In the reference stack, sign in with Telegram and open DSH at one HTTPS address. The first visit starts a container. Once it is ready, the router sends HTTP and WebSocket traffic straight to it. An idle workspace can sleep and return with the same files on a visit or for scheduled work.

## Run and operate

- [Deploy on one Docker host](/guides/deployment) or [obtain coordinated images](/guides/distribution).
- [Manage users with the optional admin panel](/guides/administration) or [connect your own policy writer](/guides/integrating-business-logic). Hand-written files also work.
- [Trace a request](/architecture/overview) through the running system. [Review trust boundaries](/architecture/networking) and [identify data to retain](/architecture/storage).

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

## Deployment limits

Use this deployment with trusted collaborators. Separate storage and networks do not isolate browser origins. Workspace code can access that user's files and managed inference credential. The controller has Docker access and does not set per-workspace CPU, memory or process limits.

This is not a multi-host scheduler. A scheduled wake is an attempt to start a workspace, not a task delivery guarantee. Policy files reload independently. Proxy counters can lag or lose buffered updates; they are not a hard spending limit.

## Replace a service

Start with the [contract map and black-box scenarios](/contracts/overview). Each component's architecture page links to the interfaces it consumes and provides. For example, [sleep negotiation](/contracts/sleep) defines what to observe in shared files, routing and container state without calling controller or workspace internals.
::
