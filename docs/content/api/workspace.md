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

The controller makes the resolved [workspace policy](/api/controller) available read-only at `/etc/cloud-dsh/config.yml` inside that user's workspace. A deployment-specific DSH extension can read `status-reporting` and display the message. It should reread the file when the controller updates it, without requiring a workspace restart.

The deployment defines the contents of this mapping. The example keys have no built-in meaning. A deployment without a custom extension need not render anything. **This file is user-readable and never enforces access.** Keep secrets out of it. To stop managed inference, [disable the vprovider](/api/llm-proxy).

## Built-in runtime notices

These notices are separate from business status. When a user installs, removes, enables or disables a plugin, DSH shows that an update is compiling. The current core keeps running. If work is active when the replacement is ready, the user sees why the update is waiting.

An idle workspace restarts automatically after notifying connected browsers. **Restart now** lets the user interrupt their own work instead. The browser should reconnect after replacement. Failed updates show a diagnostic and do not replace a working core.

Bookkeeping is part of the workspace runtime. It must not appear as a user-manageable plugin, offer a disable switch, or allow uninstall through DSH. Starter plugins remain ordinary, removable user plugins.
