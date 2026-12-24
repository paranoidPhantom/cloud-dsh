---
title: Admin MCP
description: Connect a remote MCP client to the admin panel using Telegram sign-in.
---

Open **MCP** in the [admin panel](/guides/administration) and copy the URL, for example `https://dsh.example.com/api/mcp`. Add it as a remote MCP server in your client. Choose OAuth, follow the sign-in link and sign in with Telegram as the current administrator. An existing session can take you straight to consent. Never enter a Telegram credential or upstream API key in the client.

Use the exact `/api/mcp` URL without a trailing slash. Select **Streamable HTTP**, not the original SSE transport. The server streams responses without persistent transport sessions. Check your client's support for [protocol revisions and OAuth discovery](/contracts/admin-mcp#transport) before relying on a particular ChatGPT, Claude or OpenCode integration.

## Grant permissions

Check the callback host, not just the self-reported client name. Each connection has its own grant. Choose only the permissions you need:

| Scope | Allows |
| --- | --- |
| `admin:read` | Read admitted users, sleep policy, provider access, usage, sanitized errors and the inference catalog. |
| `admin:users` | Admit and revoke users, set sleep policy and edit provider access. |
| `admin:inference` | Add, edit and delete upstreams, providers and model routes. |

Read access is selected by default. Write access requires explicit consent. **Treat inference configuration access as access to inference credentials.** A client that can set an upstream destination and reference a credential can send that credential to another destination. Only grant it to a client you trust with those credentials.

## Try a read, then an edit

Ask the client to call `list_users` with `{}`. With read access, `structuredContent.data.users` lists the admitted UIDs in registry order. The first UID is the administrator. To inspect `456`, call `get_user` with `{"uid":"456"}`. For recent upstream failures use `get_usage_errors` with the same argument. Literal headers and raw upstream error bodies are hidden.

To keep `456` awake with `admin:users`, copy `structuredContent.data.sleep.version` from `get_user` into the `set_sleep_policy` arguments:

```json
{"uid":"456","version":"<sleep.version>","sleep":{"enabled":false}}
```

This replaces the entire sleep override, including any custom timeout. Expect `structuredContent.saved: true`. Read again with `get_user` to check the stored value. To restore inheritance, use the new sleep version and `"sleep": {}`. Read permission is separate from write permission.

If a tool reports a conflict, read the affected section again and review changes before retrying. A `null` section is unavailable, not empty. A permission error requires new consent. See the [complete tool catalog](/contracts/admin-mcp#tool-catalog) for arguments, revisions and results. Tools cannot execute commands or read arbitrary files.

## Disconnect a client

Open `/admin/mcp/` to review names, creation dates and granted permissions. Choose **Revoke** for one connection or **Revoke all**. Revocation denies subsequent requests and refreshes with those credentials. Signing out of the website does not revoke connections.

Only the first UID in the [admission registry](/api/conventions#admit-or-revoke-a-user) can grant or use access. Changing the first UID blocks the old administrator's tokens without deleting the grants. Revoke unwanted grants before transfer. A missing, empty, invalid or unreadable registry denies access.

## Discover authorization

An unauthenticated request should return `401` with a Bearer challenge. If the client gets a login page, check the exact path and the [deployment overlay](/guides/administration#connect-the-optional-panel).

For a custom client, follow [discovery and dynamic registration](/contracts/admin-mcp#addressing-and-discovery). Use authorization code with S256 PKCE and send the resulting resource token as `Authorization: Bearer <token>`. Keep the latest rotated refresh token. Reusing a consumed one can invalidate the entire connection. Browser cookies, identity headers and Telegram tokens do not authenticate MCP.
