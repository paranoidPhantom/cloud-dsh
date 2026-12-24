---
title: Admission and revocation
description: Distinguish an intentional removal from a broken registry and follow the effects through each service.
---

Replace `config/allowed_ids` containing `123` and `456` on separate lines with `456` alone. This is a revocation of `123`. Deleting the file is **not** equivalent. Publishing an empty file revokes everyone, including the administrator.

## Shared input

The operator or [admin writer](/contracts/administration) MUST publish a complete file following the [UID grammar, line format and publication rules](/api/conventions). The reference stack shares `/config/allowed_ids` with the [authentication layer](/contracts/identity), controller (`REGISTRY_PATH`), optional proxy (`ALLOWED_IDS_PATH`) and optional admin (`CONFIG_DIR` plus `/allowed_ids`). Only trusted writers may change it. Workspace credentials and reports MUST NOT add members.

For core readers, compare whole UIDs case-sensitively. A configured path is distinct from an omitted setting. An empty path string does not opt out. The following outcomes apply after each reader observes the input, with an otherwise valid identity or inference token.

| Input | Controller | Managed inference | Admin |
| --- | --- | --- | --- |
| Valid list, UID present | Allow wake and normal reconciliation | Continue to provider policy | Only the first member is administrator |
| Valid list, UID absent (including empty list) | `403` on fallback; revoke | `403` | No authority for that UID; no administrator if empty |
| Configured but missing, unreadable or invalid | `503` on fallback; withdraw workspace routes, suspend reconciliation | `503`, no dispatch | No authority |
| Intentionally omitted for that service | Trust valid identity from the configured boundary | Valid token still subject to policy | No registry-free admin mode |

The controller MUST check the registry on fallback requests and restrict routes on reconciliation. When unable to read a valid registry it MUST cancel pending sleep requests, not infer deletion or erase saved schedules. This cannot roll back a previously committed exit. On recovery it MUST reevaluate membership. A valid removal takes precedence over a queued visit, an imminent schedule and permanent policy.

For a revoked UID the controller MUST withdraw candidate and direct routes, discard queued wakes, pending claims, saved deadlines and cached policy for that user, and remove managed compute and networking as described in [Docker ownership](/contracts/docker). It MUST preserve user storage. An active terminal or generation is not a reason to delay revocation. A later readmission can reuse the home and any policy still present. Removing membership does not rotate [credentials](/contracts/inference-auth); a still-valid token can become usable again.

The proxy MUST check observed membership at authorization, including before dispatch after reading the body. The admin MUST check current authority on protected operations. See [admin MCP](/contracts/admin-mcp) for grant use. The sign-in service also reads the file, but the core's whole-file validation does not establish identical parsing or session invalidation by the external authenticator. Test the [verified identity boundary](/contracts/identity) separately.

## Consistency and recovery

Readers converge independently. A successful write is not a route reload acknowledgement. The controller and proxy MUST recover from missed change notifications by rereading policy. The reference proxy refreshes on file events and at ten-second intervals; the controller also [reconciles periodically](/architecture/controller#events-and-timers). No atomic cutoff across services is guaranteed. Withdrawing routes alone need not close an established socket. Container removal interrupts live workspace sessions. Dispatched inference may finish.

## Compatibility scenarios

| ID | Preconditions | Action | Observable result |
| --- | --- | --- | --- |
| ADMIT-01 | Registry contains `Alice` and `alice`; both admitted at the trusted boundary | Wake both | Distinct homes, targets and resources; neither UID is normalized |
| ADMIT-02 | Running user with saved deadline and usable proxy token | Publish `123` followed by a line containing `bad.uid` | Controller and proxy return `503` for `123`; user routes disappear, container and deadline remain |
| ADMIT-03 | Configured registry missing, dependencies healthy | Restore a valid file containing the running user's UID | Probes recover the same workspace; inference follows its policy again |
| ADMIT-04 | Permanent running `123` with saved wake and queued visit; `456` retained | Publish only `456` | `123` gets `403` on wake and inference; no managed container, network, claim or deadline remains for `123`; home intact |
| ADMIT-05 | Multiple provisioned users | Atomically publish zero bytes | All are revoked; no administrator can edit through the panel |
| ADMIT-06 | Controller and proxy launched with registry settings omitted | Send valid trusted UID and matching credential, then an invalid UID | Valid UID can wake and use permitted providers; invalid UID cannot wake |
| ADMIT-07 | `123` first, `456` second | Reverse the two lines without removing either member | Administrative authority transfers; both workspaces remain admitted |
