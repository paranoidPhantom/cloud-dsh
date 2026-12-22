---
title: Admin MCP
description: Connect a remote MCP client to the admin panel using Telegram sign-in.
---

Add `https://dsh.example.com/api/mcp` to ChatGPT, Claude, or OpenCode as a remote MCP server. Choose OAuth, open the sign-in link, and sign in with Telegram as the current administrator. If you already have a browser session, you can go directly to the consent screen. No API key or Telegram credential goes into the MCP client.

This contract applies to deployments that enable the optional [admin panel](/implementation/deployment#admin-panel). Use the exact `/api/mcp` URL, without a trailing slash. The endpoint uses Streamable HTTP with server-sent events, not the original MCP SSE transport. It supports the `2025-11-25` and `2026-07-28` protocol revisions without persistent transport sessions.

## Grant permissions

Each connection has its own grant. On the consent screen, check the client's callback hostname and choose the permissions to delegate:

| Scope | Allows |
| --- | --- |
| `admin:read` | Read admitted users, sleep policy, provider access, usage, sanitized errors and the inference catalog. |
| `admin:users` | Admit and revoke users, set sleep policy and edit provider access. |
| `admin:inference` | Add, edit and delete upstreams, providers and model routes. |

Read access is selected by default. Write access requires explicit consent. **Treat inference configuration access as access to inference credentials.** A client that can set an upstream destination and reference a credential can send that credential to another destination. Only grant it to a client you trust with those credentials.

MCP edits use the same validation, conflict checks and file publication rules as the panel. Tool results never return literal upstream header values or raw upstream error bodies. Tools cannot execute commands or read arbitrary files.

## Disconnect a client

Open the panel's **MCP** section to view or revoke connections. Revoking a grant denies subsequent requests and refreshes with its credentials. Signing out of the admin website does not revoke MCP connections.

Only the first UID in the [admission registry](/api/conventions#admit-or-revoke-a-user) can grant or use MCP access. If the administrator changes, the old administrator's tokens stop authorizing requests even before their expiry. If the registry is missing, invalid, or unreadable, access fails closed.

## Discover authorization

Unauthenticated MCP requests receive `401` with a Bearer challenge pointing to `/.well-known/oauth-protected-resource/api/mcp`, not an HTML login redirect. The metadata names the exact MCP URL as its resource and advertises the same origin as its authorization server. The authorization server advertises its endpoints at `/.well-known/oauth-authorization-server`.

Clients use OAuth authorization code with S256 PKCE and can register automatically. Telegram authenticates the administrator in the browser. The MCP client receives a separate access token for this resource and sends it in the `Authorization: Bearer` header. The service does not accept a Telegram token, a browser session cookie, or an identity header as an MCP credential.
