---
title: Show information inside a workspace
description: Display plan information and distinguish it from built-in runtime notices.
---

To tell a user when their plan resets, publish `config/controller/123.config.yml`:

```yaml
status-reporting:
  plan: Standard
  limited: true
  message: Daily usage limit reached
  resetsAt: 1797795600
```

The controller makes the resolved [workspace policy](/api/controller) available read-only at `/etc/cloud-dsh/config.yml` inside that user's workspace. A deployment-specific DSH extension can read `status-reporting` and display the message. Reopen the file after replacement so a running workspace can show the next message without a restart.

The deployment defines the contents of this optional mapping. The example keys have no built-in meaning. Without an extension, publishing this example displays no banner. Removing a scoped value can reveal an [inherited value](/api/conventions). **This file is user-readable and never enforces access.** Keep secrets out of it. To stop managed inference, [disable the vprovider](/api/llm-proxy).

## Built-in runtime notices

Enable an optional plugin in **Plugins**. Compatible changes apply immediately. If a plugin needs optimization, the workspace builds it silently in the background. A plugin that cannot load live may need a restart before it becomes available. These notices work without a `status-reporting` extension.

Experimental Inspector is unsupported in this workspace. Enabling its bundle reports a compatibility error without changing the selection.

When a replacement is ready, the owner sees the affected plugins when known, whether restart is needed to activate the change, and two actions:

- **Restart** approves this update and can interrupt active work. The page reloads when the replacement is ready. If approval fails, check the latest offer before retrying.
- **Later** dismisses this offer in the current page only. Another tab or a reload can show it again. A new plugin change invalidates the old offer.

The workspace never restarts automatically for an optimization, even when idle. It can sleep normally after the build finishes and use a compatible optimized build on wake. If a build fails while DSH is running, **Plugin build failed** points to the workspace logs. **Dismiss** closes the message. The existing workspace keeps running; the new plugin may be unavailable.

Bookkeeping is part of the workspace runtime. It must not appear as a user-manageable plugin, offer a disable switch, or allow uninstall through DSH. Starter plugins remain ordinary, removable user plugins.
