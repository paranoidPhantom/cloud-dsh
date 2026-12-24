---
title: Service contracts
description: Find the boundaries for a replacement service and turn observable examples into portable compatibility checks.
---

To replace the controller, for example, keep the same users, policy files, Engine, router, workspace image and proxy. Change only how the controller is launched or deployed. An existing user must still reach the same home. A previously saved wake must still work without a browser visit.

## Boundary map

Read a row from either end. The linked contract owns the exchange; linked API schemas are part of that contract. A service can be a producer in one direction and a consumer in the other.

| Boundary | Participants | Observable interface |
| --- | --- | --- |
| [Identity](/contracts/identity) | Ingress, sign-in, router, controller, admin | Host, paths, verified headers, redirects and upgrades |
| [Admission](/contracts/admission) | Policy writer, sign-in, controller, proxy, admin | UID registry, denial, withdrawal and recovery |
| [Routing](/contracts/routing) | Controller, router, browser, workspace | Route snapshot, fallback, polling and two probes |
| [Docker ownership](/contracts/docker) | Controller, Engine, router, proxy | Labels, networks, discovery, adoption and deletion |
| [Provisioning](/contracts/provisioning) | Controller, workspace | Mounts, environment, startup and exit |
| [Configuration](/contracts/configuration) | Writer, controller, workspace | Resolved policy and native patches |
| [Workspace HTTP](/contracts/workspace-http) | Browser, router, launcher, DSH | Session bootstrap, readiness, WebSocket and core updates |
| [Presence](/contracts/presence) | Workspace, controller | Untrusted activity reports and deadlines |
| [Sleep](/contracts/sleep) | Controller, workspace, router | Claim, acknowledgement, cancellation, exit and wake |
| [Inference credentials](/contracts/inference-auth) | Controller, workspace, proxy | Shared key and workspace authorization |
| [Managed inference](/contracts/inference) | Policy writer, workspace, proxy, upstream | Catalog, dispatch, streaming and failures |
| [Usage](/contracts/usage) | Proxy, admin, policy reader | Counters, errors and persistence |
| [Administration](/contracts/administration) | Browser, admin, core file readers | Operations, revisions and policy publication |
| [Admin MCP](/contracts/admin-mcp) | MCP client, ingress, admin, authorization server | Discovery, delegation, tools and revocation |
| [Persistence](/contracts/persistence) | All stateful services and their replacements | Retained data, derived artifacts and recovery |

## Reading a requirement

**MUST** and **MUST NOT** define compatibility. **SHOULD** identifies a recommendation that can have a justified exception. **MAY** allows an option. A conditional requirement applies when its feature is enabled. Protocol steps, schema tables and expected scenario outcomes specify the behavior of those requirements. Examples use synthetic users and times. Values marked as examples are not constants. Internal mechanisms in [architecture](/architecture/overview) are not additional requirements.

Unless specified otherwise, file paths are relative to the reference deployment, time fields are Unix seconds, and a safe integer is an integer from −9,007,199,254,740,991 through 9,007,199,254,740,991. Use UTF-8 for text files. Object key order and whitespace are not significant unless bytes are explicitly part of a signature or revision. Preserve case in identifiers. Do not infer cross-file atomicity, instantaneous invalidation, delivery deadlines or exactly-once execution from an example.

## Running a scenario from outside

1. Use a disposable project with case-sensitive storage, synchronized clocks and isolated users `123` and `456`. Unless a scenario overrides it, use a valid registry, healthy dependencies, no scoped policy and no prior work for the test user. Enable the relevant optional service for tests of that service.
2. Keep the fixture, neighbor versions, input history and assertions fixed across runs. Supply inputs through real boundaries: a browser or HTTP client, atomic file replacement, recorded upstream responses, or an independently launched protocol peer. For example, a workspace fixture can answer probes and delay an acknowledgement by withholding its report. Never require service imports, in-process hooks, a specific language or a private clock.
3. Observe HTTP status, headers and bodies, WebSocket frames, mounted files, public policy, upstream traffic or Engine state. For a negative assertion, also establish progress (for example, another successful probe or a later claim). Do not use log messages, method call counts or a private cache as the oracle.
4. For eventual results, allow dependencies to recover and changes to propagate. A test harness can bound its own wait; that bound is not a service-level guarantee. Anchor time-sensitive steps to observable events and real timestamps. Polling `/_cloud-dsh/wake` is **not passive**: it can start a workspace or cancel sleep.

Scenario IDs identify stable behaviors. Preserve them across page moves; add a new ID for a different behavior. The scenarios specify checks, not a report of tests already run. See [existing coverage](/architecture/overview#what-existing-checks-cover).
