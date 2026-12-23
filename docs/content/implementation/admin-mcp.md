---
title: Admin MCP implementation
description: Route remote MCP and OAuth requests without changing the existing Telegram login or workspace routing.
---

Implement the [Admin MCP contract](/api/admin-mcp) in `_product/`. Keep Next.js standalone and run the OAuth authorization server on a separate private listener. Run the MCP tool handlers in the admin application, alongside the browser API, so both interfaces use the same policy writer.

## Ingress and identity

Route the exact public MCP and discovery paths to the product without a browser session. Allow public token exchange and client registration. Keep authorization and consent behind the existing Telegram login. Preserve the request method, query string, bearer header and SSE response through the proxy. The externally advertised URL is canonical even when ingress rewrites the upstream path.

Separate the browser and MCP authenticators. Only the browser authenticator reads the proxy's verified identity header. Keep the existing browser write origin check and protect the consent POST against CSRF. The MCP authenticator verifies the bearer token for this resource and resolves the administrator UID. Both check the live admission registry before granting access to the shared admin operations.

Serve consent and browser authorization errors using the generated HTML directory mounted through `ADMIN_BROWSER_TEMPLATES`. Escape dynamic text and form values, show only requested scopes, and send a content security policy allowing only the embedded stylesheet by its SHA-256 hash, same-origin form submission and no scripts or framing. Keep machine endpoint responses and authorization redirects unchanged.

## Authorization state

Use `oidc-provider` for OAuth and persist its state in SQLite, outside the config directory. Use automatic client registration initially; do not advertise client ID metadata document support until a restricted fetch mechanism is implemented. Rotate public-client refresh tokens and deny code exchange and refresh if the UID is no longer the current administrator. Keep the Telegram credentials and browser session signing secret in the existing auth proxy.

## Verification

Run protocol tests using a fixture registry and a test browser identity. Cover discovery, consent, redirect URI validation, PKCE, code replay, refresh rotation, resource and scope enforcement, revocation, administrator transfer, invalid registries, edit conflicts and redaction. Verify both negotiated protocol revisions and SSE delivery through the opt-in Compose overlay on a disposable Docker host. Test real Telegram sign-in and linking, listing, calling and reconnecting from ChatGPT, Claude web and OpenCode before claiming client compatibility.
