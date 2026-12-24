---
title: Admin panel
description: Trace a browser edit through the optional product's shared policy writer and identify the boundaries for a replacement.
---

Select **Always on** for `456` in `/admin/`. The dashboard submits the sleep revision it read. The server replaces `config/controller/456.config.yml`; the controller notices the scoped policy and can start the workspace. The panel never calls Docker or waits for a successful start.

## Independent deployment

`_product/compose.yml` builds one local `admin` service outside the core image workflow. Its standalone Next.js application listens on port 3000 with `/admin` as the base path. The opt-in proxy overlay directs admin traffic there before workspace selection. Only `auth-proxy` shares its externally managed internal network. See [networking](/architecture/networking) and the [installation guide](/guides/administration).

The product mounts the whole case-sensitive config directory read-write at `/config`, its own authorization volume at `/data` and generated browser templates read-only at `/templates`. It has no Docker socket, user homes, deployment signing key, upstream environment or login credentials. The mount still gives broad authority: the writer can read sensitive files and redirect upstream requests. Output redaction protects clients, not the writer itself.

## One edit path

1. `_product/app/page.tsx` verifies the proxy identity and renders an initial snapshot. `_product/components/dashboard.tsx` tracks the selected tab, UID and period in the URL fragment. It requests a fresh snapshot on user selection, refresh and successful saves. A bookmark for a removed member falls back to the administrator. The HTTP API itself returns `404` for that member.
2. `_product/app/api/route.ts` checks the media type and delegates to `_product/lib/admin.ts`. The browser path checks Origin on writes and takes the UID only from the verified header. The [MCP path](/architecture/admin-mcp) supplies a verified token subject instead. Both reread `allowed_ids` and use the same snapshot and command functions.
3. `_product/lib/schema.ts` restricts edits to a subset of the shared policy. The snapshot loads sections independently. It strips unlisted model and error fields and hides the entire header map when any value is not editable. Availability means the files passed the panel's checks. For example, an unset variable can still make a saved catalog unusable at the proxy.
4. The single process reads, checks and publishes synchronously. A temporary sibling starts private, inherits the existing file's ownership and permissions, then replaces it by rename after a final content check. Revisions include raw input text, so even a comment change can cause a conflict. An independent writer can still race the last check or change another input. There is no cross-file lock.

The editor rewrites YAML. It does not preserve comments or offer repairs for malformed policy. A former user's override can still block a provider deletion even though that user is no longer selectable. The operator can inspect the retained file outside the panel. Never interpret a failed read as permission to erase that file.

## Evidence and limits

`_product/lib/admin.test.ts` exercises route and writer functions against temporary files: administrator changes, invalid registries, cross-origin writes, stale edits, inheritance, dependency checks, redaction and bucket expiry. `_product/compose.test.ts` compares rendered projects, mounts, network membership, routes and login settings. Neither drives a real browser through the deployed proxy or proves that downstream services applied a save.

## Replacement checklist

- Start with the [contract map](/contracts/overview). Preserve [verified identity and admin routes](/contracts/identity), the [admission registry](/contracts/admission) and separation from [workspace routing](/contracts/routing).
- Provide the [browser and writer interface](/contracts/administration) including partial snapshots, errors, revisions and single-file publication. Keep browser and [MCP](/contracts/admin-mcp) callers consistent.
- Preserve scoped [controller configuration](/contracts/configuration), [managed inference policy](/contracts/inference) and read-only [usage](/contracts/usage). Test existing files, including hidden fields and former members.
- Retain [persistent state](/contracts/persistence), including [OAuth continuity](/contracts/admin-mcp#replacement-and-persisted-format) when replacing the whole product. Run the administration scenarios with the same core readers and browser credentials.
