---
title: Workspace policy
description: Set idle timeouts, keep selected workspaces running and install starter plugins.
---

## Keep one workspace running

Create `config/controller/123.config.yml`:

```yaml
sleep:
  enabled: false
```

The controller provisions user `123`'s workspace even before the first visit and keeps it running across restarts. The user must still be admitted. Remove the override to restore the deployment policy.

## Set defaults for new and existing users

In `config/controller/global.config.yml`:

```yaml
sleep:
  enabled: true
  timeout: 5m
defaultPlugins:
  - dshmarket@1.88.2
```

The timeout applies to existing workspaces. The plugin list only applies when initializing a new DSH home. A user who uninstalls a starter plugin won't get it back on wake, restart or image upgrade. Installation is best-effort: a failed starter plugin does not block provisioning.

## Settings

| Key | Meaning |
| --- | --- |
| `sleep.enabled` | Defaults to `true`. Set to `false` to keep the workspace running. A global `false` keeps already provisioned users running; it does not enumerate potential users. |
| `sleep.timeout` | Idle time before sleep. Defaults to `5m`. Use a positive integer followed by `s`, `m` or `h`. Ignored when sleep is disabled. |
| `defaultPlugins` | List of nonempty starter package specifications. Defaults to `[]`. Set `[]` to replace an inherited list with no starter plugins. |
| `status-reporting` | Optional mapping for [workspace extensions](/api/workspace). Informational only. |

Both global and scoped files use the same settings. See [inheritance](/api/conventions). A user does not need a scoped file to get a workspace.

Publish complete files by atomic replacement. The controller watches for changes and reconciles every 10 seconds. Unknown settings outside `status-reporting`, incorrect types and malformed documents are invalid. The controller keeps each affected user's last valid settings and administrative patches in memory. Without a previous valid snapshot, including after a controller restart, it blocks provisioning and routing for that user until repaired. A missing file restores inheritance.

## What keeps a workspace awake?

The idle countdown starts when the last blocker clears. A connected DSH tab counts, even when hidden or minimized. So do running or pending turns, unsettled jobs, open terminals, and essential startup or compilation work. An idle shell prompt in a running terminal counts as work.

A future schedule alone does not keep a workspace awake. The controller wakes it **30 seconds before** the next execution and keeps it awake through that window. A missed wake starts as soon as the controller recovers. DSH decides which scheduled tasks to deliver.

Sleep stops the container without deleting files. Opening DSH or reconnecting an existing browser tab wakes it. A new visit during shutdown cancels a pending sleep or waits for a committed shutdown and wakes the workspace again. Missing, invalid or stale presence resets the idle countdown and leaves the workspace running.

## Revoke a user's workspace

Remove the UID from the [shared access list](/api/conventions#admit-or-revoke-a-user). Revocation overrides permanent settings and scheduled wakes. The controller withdraws routes and can kill the workspace immediately, interrupting turns and terminals. It removes the container and its network but keeps persistent files.

Deleting a user configuration is **not** revocation. Neither is publishing `status-reporting.limited`. See [managed inference](/api/llm-proxy) for the separate provider access policy.
