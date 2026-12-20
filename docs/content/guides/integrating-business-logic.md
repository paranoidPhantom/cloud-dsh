---
title: Give a user premium access for one usage period
description: Coordinate workspace policy, model access and usage reporting without an admin panel.
---

Suppose your service offers a shared model to everyone. Premium members also get a larger model and an always-on workspace. When a member uses their daily allowance, only the larger model becomes unavailable. The workspace stays open.

This example uses user `123` and the [Standard and Premium catalog](/api/llm-proxy). It needs no admin panel. A script or an operator can publish the same files.

## 1. Upgrade the workspace

Set `config/controller/123.config.yml`:

```yaml
sleep:
  enabled: false
status-reporting:
  plan: Premium
  limited: false
```

The [controller](/api/controller) keeps the admitted user's workspace running. The status is available to a [custom UI](/api/workspace). Neither setting grants access to a model.

## 2. Grant the model

Set `config/llm-proxy/123.config.yml`:

```yaml
vproviders:
  premium:
    enabled: true
```

Standard remains enabled by inheritance. DSH [discovers both providers](/api/llm-proxy#managed-providers-in-dsh) without a Cordis patch. No provider secret passes through the workspace policy file.

## 3. Decide when to pause access

Read `config/llm-proxy/123.usage.yml`. Suppose your plan permits 100,000 **output** tokens on `premium/smart` per daily period. Inspect `daily.vproviders.premium.smart.output` and [check the bucket expiry](/api/usage). The threshold is your policy, not a proxy setting.

When an unexpired bucket reaches the threshold, replace the proxy override:

```yaml
vproviders:
  premium:
    enabled: false
```

Then update the controller file, preserving the permanent workspace:

```yaml
sleep:
  enabled: false
status-reporting:
  plan: Premium
  limited: true
  message: Premium is paused. Standard remains available.
  resetsAt: 1797795600
```

Here `resetsAt` is the example daily bucket's expiry. Compute it from the member's actual `daily.start`. Publish each [complete document atomically](/api/conventions). The two services reload independently, so the message is not confirmation that inference has stopped.

## 4. Restore access without waiting for another request

At expiry, check membership again. If the member is still eligible, restore the overrides from steps 1 and 2. Do not wait for the usage file to change: a member who cannot use Premium might make no further requests. Do not delete the proxy file to restore Premium; the catalog disables it by default.
