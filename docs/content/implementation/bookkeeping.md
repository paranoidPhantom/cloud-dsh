---
title: Built-in bookkeeping
description: Report workspace activity and coordinate a safe shutdown with the controller.
---

Consider a workspace with a hidden browser tab, an open terminal and a job scheduled for tomorrow. Closing the tab alone does not make the workspace idle. After the terminal closes, the controller can sleep it and use the next scheduled occurrence to wake it later.

## Report facts, not policy

Report a fresh timestamp, connected client count, active-work state and earliest upcoming DSH execution through a private, per-workspace filesystem mount. A workspace may influence its own report, never another user's report or an administrative file. Treat reports as untrusted input, not commands or authority to select a UID.

The [controller](/implementation/controller) applies the [idle policy](/api/controller#what-keeps-a-workspace-awake). DSH owns the schedule, including recurrence and missed occurrences. The controller only retains the next wake time. Refresh it when tasks change and before sleep. The compiler and launcher must also signal that essential work is underway.

Browser presence matters to sleep but not to [automatic core replacement](/implementation/compilation). Retain enough information about work blockers to explain a deferred restart. Publish `presence.json` atomically on changes and every five seconds. A missing, invalid or more than 15-second-old report resets the idle countdown.

## Claim an idle workspace

1. After the timeout, the controller writes a sleep request to the workspace's read-only input directory. Bind the request to a single launcher generation and claim ID.
2. The launcher stops accepting new work, checks blockers, clients and the schedule again, and acknowledges or rejects the claim through its writable report directory. An uncommitted claim expires after ten seconds.
3. Before committing sleep, the controller saves the next execution time in `state/<uid>/wake.json`. A reconnect before commit cancels the claim. After commit it queues a wake instead.
4. The launcher shuts down gracefully only on a matching commit. If the claim expires or is cancelled, reopen admission. Never stop the workspace just because the last presence report looked idle.

## Integrate without becoming a managed plugin

Attach bookkeeping directly to the host outside the loader inventory. A final overlay alone can still appear as a manageable entry on DSH `0.3.0-rc.4`. Do not generate a plugin settings page. Supply client contributions for [runtime notices](/api/workspace#built-in-runtime-notices) separately from the administrative plugin inventory.

Verify the running component is absent from installed and optional plugin lists and cannot be disabled or removed through DSH management actions. A hidden-by-default bundle alone may become visible when active. Check the [upstream manager](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/boot/plugin-manager/README.md) and [web UI](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/client/ui-plugin-manager/README.md) on the chosen version before considering any UI patch.

## Refresh managed models

Discover the [authorized catalog](/api/llm-proxy#workspace-requests) using the workspace token. Register managed pi-ai adapters separately from user settings and refresh every ten seconds. A catalog refresh should not recompile the core. A stale UI never grants access. Personal providers must still work when discovery fails or no proxy is configured.
