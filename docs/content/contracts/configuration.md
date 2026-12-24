---
title: Workspace configuration publication
description: Resolve controller policy and publish separate read-only policy and Cordis inputs to one workspace.
---

A policy writer can set `config/controller/global.config.yml` to `sleep: {timeout: 15m}` and `config/controller/123.config.yml` to `status-reporting: {plan: Standard}`. Before starting workspace `123`, the controller MUST publish this effective `config.yml` in that workspace's [input directory](/contracts/provisioning):

```json
{"sleep":{"enabled":true,"timeout":"15m"},"defaultPlugins":[],"status-reporting":{"plan":"Standard"}}
```

## Resolve one user

The following linked schemas are normative. Apply [file conventions and inheritance](/api/conventions), [workspace policy types, defaults and validation](/api/controller#settings) and [native patch semantics](/api/cordis). All paths below are under `config/controller/`; `UID` is the exact admitted identity.

| Source | Published under `/etc/cloud-dsh/` | Absent source |
| --- | --- | --- |
| `global.config.yml`, then `UID.config.yml` | `config.yml`, a complete YAML mapping readable as the effective policy (the controller writes JSON) | Inherit the previous layer; built-ins always supply `sleep` and `defaultPlugins` |
| `global.cordis.yml` | `global.cordis.yml`, native YAML patch sequence | `[]` |
| `UID.cordis.yml` | `user.cordis.yml`, native YAML patch sequence | `[]` |

Validate each layer independently **before** inheritance. A valid scoped value does not repair an invalid global value. For patches the controller MUST check sequence shape, not invent a mapping merge or require a known DSH row. A sequence can pass publication and still be unusable by DSH. Preserve patch order and contents. `status-reporting` is absent unless supplied; its nested mappings merge recursively, scalar and list values replace. It conveys [information, not authority](/api/workspace).

## Failure and visibility

The controller MUST resolve the four sources together per UID before accepting a new snapshot. On malformed input or a read failure other than absence, keep using that UID's previous valid snapshot, including the patches. With no valid snapshot, withhold routing and provisioning until repaired. This does not order destruction of a running container. The snapshot is not a durable fallback across controller restart. Revocation overrides it.

Publish complete files atomically, each by replacement within the mounted directory. A failed publication MUST NOT lead to a new start using incomplete inputs. Retry on reconciliation. There is no transaction across files: readers can observe different revisions. Running workspaces receive new files; stopped workspaces without a reason to start need not have up-to-date copies. No publication includes registry entries, proxy settings or other users' policies.

The controller uses resolved sleep settings on reconciliation. An explicit scoped `sleep.enabled: false` can introduce a user; inheriting global `false` alone cannot. A workspace MUST apply the two administrative patch layers at workspace startup, below editable user patches. An in-container core restart is not a new configuration snapshot. Starter installation follows [first-home rules](/contracts/provisioning). A custom status reader SHOULD reopen the file after replacement.

## Compatibility scenarios

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| CONFIG-01 | No controller directory | Wake an admitted user | Resolved file contains `sleep: {enabled: true, timeout: 5m}` and `defaultPlugins: []`; both patch lists empty |
| CONFIG-02 | Global plugins `[starter]`, status `{a: 1, b: 2}` | Supply scoped `defaultPlugins: []` and status `{a: 3}` | Resolved list empty; status `{a: 3, b: 2}`; global file unchanged |
| CONFIG-03 | Valid running snapshot | Publish scoped `sleep: {enabled: false, timeout: 0s}` then change global patches | Old policy and patch files remain effective; repairing timeout publishes both changes |
| CONFIG-04 | Invalid patch mapping, no cached snapshot | Request a wake, then replace mapping with `[]` | No start or direct route while invalid; queued wake proceeds after repair |
| CONFIG-05 | Two admitted users without homes; global sleep disabled | Add scoped `sleep: {enabled: false}` only for `123` | Only `123` starts without a visit |
| CONFIG-06 | Distinct valid patches for global, scoped and editable user layers targeting one row | Start, change administrative files, then start again | User override wins; separate input sequences update; editable patch remains intact |
| CONFIG-07 | Running with `15m` global and `1h` scoped timeout | Remove scoped file | Effective timeout returns to `15m`; membership and home unchanged |
