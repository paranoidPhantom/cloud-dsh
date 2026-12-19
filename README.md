[![AI:X EXECUTE](https://img.shields.io/badge/AI-EXECUTE-grey?style=flat&logoSize=auto&labelColor=13171f)](https://0rwx.com)

![diagram](diagram.png)

---

> [!NOTE]
> This is a prototype vibe coded with GPT-6.2 Astra. I will rewrite it in Rust to [![AI:0 ZERO](https://img.shields.io/badge/AI-ZERO-grey?style=flat&logoSize=auto&labelColor=13171f)](https://0rwx.com) in January, after I use it for a while and gather an understanding of what needs to change. The rewrite will include numerous UX and architectural improvements.

---

# DSH behind Telegram login

Run DeepSeek Harness on one HTTPS hostname. Each allowlisted Telegram user gets a separate container, persistent workspace, and DSH home.

`Browser → Traefik (HTTPS) → oauth2-proxy (Telegram login) → workspace router → that user's DSH`

## Quickstart

Use Docker Engine 25 or newer and Docker Compose 2.23.1 or newer on the server. Point your hostname at it and leave TCP ports 80 and 443 open for Traefik.

```sh
git clone https://github.com/paranoidPhantom/cloud-dsh.git && cd cloud-dsh
cp .env.example .env && chmod 600 .env
cp config/allowed_ids.example config/allowed_ids
cp -n config/cordis/cordis.patch.yml.example config/cordis/cordis.patch.yml
```

1. Fill in `.env` using the [template](./.env.example). Set `PUBLIC_HOST` once, e.g. `dsh.example.com`. For that host, register `https://dsh.example.com` and `https://dsh.example.com/oauth2/callback` in @BotFather.
2. Replace the sample in `config/allowed_ids` with one numeric Telegram user ID per line.
3. Optionally put starter files in `template/workspace/`. Run `docker compose build workspace-image`, then `docker compose up -d`. The workspace controller uses the local image when it creates a workspace on first access.
4. Open `https://<host>/` and sign in with Telegram. An expired DSH session renews automatically while your Telegram session is valid.

Use `docker compose logs workspace-controller` to check provisioning errors. The controller has write access to the Docker socket, which is effectively root access on a rootful Docker host. Do not give workspace containers access to the socket.

## Workspace image

`docker compose build workspace-image` builds `cloud-dsh-workspace:local` with the published `@deepseek-ai/dsh` npm package. The version is pinned in `dsh/Dockerfile`; the build does not compile DSH from source. The image includes Google Chrome Stable and Chrome DevTools MCP alongside Git/SSH, Python, Node.js, and common shell tools.

New and existing workspaces get browser tools when recreated from the image. Each chat starts its own sandboxed headless Chrome on first browser tool use or when you open Browser Preview. Up to two browsers can run per workspace. Starting a third closes the least recently used browser, not its chat, and keeps its profile. This can interrupt a running tool call. Tool calls, opening a preview and interacting with the page count as use; passive frames and resizing do not. Click **Resume** in a paused preview or use a browser tool to reopen that chat's browser.

The host must support unprivileged user namespaces. The [workspace seccomp profile](./config/chrome-seccomp.json) is based on [Moby's default profile](https://github.com/moby/profiles/blob/8c7b0d245fcc96dcb12ded02e1c2a976933cda90/seccomp/default.json) for amd64 and arm64, with `CLONE_NEWUSER` allowed for Chrome's sandbox.

Each chat has a persistent Chrome profile under `/dsh-home/browser-profiles/` (the user's `dsh-config` mount). Forks get separate profiles. Unloading a chat stops Chrome but keeps its cookies, site storage, history and cache. Chrome attempts to restore tabs on next use. Expired logins, unsaved input and changes before a crash may not survive. Profiles for deleted chats are pruned against stored session records at startup. Treat this directory and backups as sensitive: chats share a Unix account, so profiles do not protect against agents with shell access.

Open **Browser Preview** in the right sidebar to use the same Chrome as the chat's agent. Both can click and type at once. The tab strip controls which webpage you see, independently of the agent's target. **Send clipboard to page** inserts local text into the focused page field. **Copy selected text from page** copies selected page text to your device. The viewer streams rendered pages, not the desktop or native file dialogs.

Chrome DevTools MCP and the preview connect to the same loopback-only debugging endpoint per chat. The iframe receives JPEG frames through an owner-only DSH WebSocket. No additional public ports or hostnames are needed. Up to four viewers can connect at once. Hiding the panel or browser tab disconnects the viewer without closing Chrome. Input counts as activity; watching alone does not prevent idle shutdown. Reload `/` to wake a sleeping workspace.

## Manage users

Open `/dozzle/` to view this project's container logs. Only the **first numeric ID** in `config/allowed_ids` has access after Telegram login. Blank lines and comments do not count. Reorder the IDs to transfer access.

The controller watches `config/allowed_ids` and applies changes without restarting Compose. New IDs receive a copy of the template on first access; existing workspaces are never reseeded. Removing an ID drops its routes and removes its container and network but keeps `users/<id>/` for recovery. On graceful shutdown, including `docker compose down`, the controller kills managed workspace containers but keeps their containers, images, networks, and host-mounted files. After a restart, it reuses existing containers from the current workspace image. Manage the workspaces through the allowlist, not as Compose services.

Opening `/` after Telegram sign-in starts your workspace on demand. After five minutes without user activity, DSH turns, background jobs, open terminals, or active schedules, the controller stops the container without removing it. Reload `/` to wake it; background reconnects do not wake it. A failed activity check leaves the workspace running.

New web profiles start with `dshmarket@1.88.2`. Edit [template/plugins.txt](./template/plugins.txt) to change the defaults: one pinned npm package per line, or an empty file for none. Provisioning installs them once, before the workspace starts; no image rebuild is needed. Existing profiles are not updated; users on an older, incompatible DSH Market version can update it separately.

Workspaces run DSH under Bun by default. On start, the container compiles the profile's active installed plugins into a cached Bun AOT executable. The first start after installing or changing plugins or profile config recompiles once; later wakes reuse the cached executable. Plugin changes require a workspace restart. If compilation fails, the workspace falls back to the Node runtime.

`users/<id>/workspace/` holds that user’s files. The previous single-user `workspace/` and `dsh-config/` are not migrated or deleted. Assign any old data to its intended owner explicitly; never put credentials in the template.

Use this shared hostname for trusted collaborators. Containers have separate storage and networks, but browsers treat all workspaces as one origin.

## Cordis configuration

Edit `config/cordis/cordis.patch.yml` on the VPS. Git ignores this live file; the repo ships a [template](./config/cordis/cordis.patch.yml.example) with no overrides. Each workspace reads the live patch after its own settings. Keep credentials out of it.

For one user, edit `users/<id>/dsh-config/profiles/web/cordis.patch.yml`. A shared entry replaces that plugin’s whole `config`, not just the keys it names. See the [plugin settings catalog](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/config-catalog.md).

This deployment previously used [dsh-docker](https://github.com/devLythen/dsh-docker) by [devLythen](https://github.com/devLythen).
