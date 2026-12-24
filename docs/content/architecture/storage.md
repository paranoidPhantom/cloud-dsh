---
title: Storage and recovery
description: Which data survives sleep, service replacement or revocation and which artifacts can be rebuilt.
---

If the controller disappears while a user works, DSH runs in its own container. The next controller can find that container, read its reports and publish a fresh route. It does not need a database of active browser connections. If the workspace was asleep, a small deadline file can make it discoverable without a browser.

## State on one host

```text
deployment/
  config/                 operator and admin policy, proxy usage
  users/123/
    workspace/            user files
    dsh-config/           DSH home and web profile
    cache/                rebuildable executables and manifests
  state/123/wake.json     next known execution, not the task itself
  runtime/123/
    inputs/               controller publications and sleep claim
    reports/              workspace observations and acknowledgement
  routes/workspaces.yml   derived L2 configuration
  secrets/workspace.key   shared only with the inference proxy
```

The host bind sources are visible to the Docker daemon. Container paths alone would be insufficient to launch a sibling container, so the controller inspects its own mounts. It exposes only [five user directories](/contracts/provisioning). A workspace can modify its reports, home and cache. It cannot change the directory containing its controller inputs. The controller treats reports as untrusted even though they are local files.

## Different lifetimes

| Lifetime | Examples | Consequence |
| --- | --- | --- |
| Authoritative, retained | Policy, admission order, user workspace, DSH home, proxy usage snapshots, shared key, admin OAuth volume | Revoking access is not data erasure. Restoring an old policy or grant database can restore authority. |
| Recoverable from other data | Core cache, resolved inputs, published route snapshot | The launcher checks compatibility; the controller rebuilds publications. Don't treat these files as administrative sources. |
| Coordination across restarts | Managed container and network labels, wake file, in-flight claim | A controller restart needs these even though a full application database is unnecessary. A claim expires; a wake deadline can remain overdue. |
| Live observations | Client counts, acknowledgements, active jobs, readiness, idle history, pending visits, unflushed usage | A mounted file can survive its producer. Generation, age and claim matching matter more than existence. |

The reference deployment also stores certificate material in the `letsencrypt` volume and authorization state in the optional product's `mcp-oauth` volume. Login configuration, cookie secret and upstream credential environment are operator inputs outside the user tree. Neither a workspace nor a core policy reader needs the admin database.

## Failure boundaries

Same-directory renames let readers see a whole old or new file, not a transaction spanning multiple files or a guarantee against power loss. An inaccessible registry blocks access without ordering destruction. A malformed controller policy can fall back to memory until restart; invalid inference policy does not grant old access. Invalid usage data blocks updates for that user rather than resetting their counters.

Sleep usually leaves a stopped container. A changed creation specification can replace it on wake, and revocation removes it. Files in the container's writable layer are therefore not durable workspace storage. See [compiled-core caching](/architecture/compilation), [admission outcomes](/contracts/admission) and [persistent state compatibility](/contracts/persistence).

## Replacement checklist

- Preserve [Docker ownership](/contracts/docker), [user mounts](/contracts/provisioning), [configuration sources](/contracts/configuration) and [wake state](/contracts/sleep).
- Rebuild [routes](/contracts/routing) and revalidate [presence](/contracts/presence); never replay an arbitrary old acknowledgement.
- Preserve [inference credentials](/contracts/inference-auth), [usage](/contracts/usage), [admin policy](/contracts/administration) and [OAuth continuity](/contracts/admin-mcp). Check the [cutover scenarios](/contracts/persistence).
