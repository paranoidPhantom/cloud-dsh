[![AI:X EXECUTE](https://img.shields.io/badge/AI-EXECUTE-grey?style=flat&logoSize=auto&labelColor=13171f)](https://0rwx.com)

> [!NOTE]
> This is a prototype vibe coded with GPT-6.2 Astra. I will rewrite it in Rust to [![AI:0 ZERO](https://img.shields.io/badge/AI-ZERO-grey?style=flat&logoSize=auto&labelColor=13171f)](https://0rwx.com) in the coming weeks, after I use it for a while and gather an understanding of what needs to change. The rewrite will include numerous UX and architectural improvements.

# DSH behind Telegram login

Run DeepSeek Harness on one HTTPS hostname. Each allowlisted Telegram user gets a separate container, persistent workspace, and DSH home.

`Browser → Traefik (HTTPS) → oauth2-proxy (Telegram login) → workspace router → that user's DSH`

## Quickstart

Use Python 3 and Docker Compose 2.23.1 or newer on the server. Point your hostname at it and leave TCP ports 80 and 443 open for Traefik.

```sh
git clone https://github.com/paranoidPhantom/cloud-dsh.git && cd cloud-dsh
cp .env.example .env && chmod 600 .env
cp config/allowed_ids.example config/allowed_ids
cp -n config/cordis/cordis.patch.yml.example config/cordis/cordis.patch.yml
sh dsh/build.sh
```

1. Fill in `.env` using the [template](./.env.example). Set `PUBLIC_HOST` once, e.g. `dsh.example.com`. For that host, register `https://dsh.example.com` and `https://dsh.example.com/oauth2/callback` in @BotFather.
2. Replace the sample in `config/allowed_ids` with one numeric Telegram user ID per line.
3. Optionally put starter files in `template/workspace/`. Run `sudo python3 provision.py`, then `docker compose up -d --remove-orphans`. All workspaces use the same local image.
4. Open `https://<host>/` and sign in with Telegram. An expired DSH session renews automatically while your Telegram session is valid.

**`workspace-routes: invalid compose project`?** Run `sudo python3 provision.py` first and fix any error it reports. It writes `compose.override.yaml` only on success. If you pass `-f`, include both files: `docker compose -f compose.yml -f compose.override.yaml config --services` should list one `dsh-<id>` per allowed ID before you start the stack.

## Workspace image

`sh dsh/build.sh` resolves the newest upstream `dsh-v*` tag, including prereleases, to a commit. It builds and packages the DSH CLI and web client from that checkout. For a repeatable build, pass the printed commit SHA; a tag also works. The default image uses Debian slim and includes Git/SSH, Python, Node.js, and common shell tools, but no browser or build toolchain.

The upstream source build needs several GiB of RAM. For a small VPS, build on a larger machine for the VPS's platform and transfer `cloud-dsh-workspace:local` with `docker save` and `docker load`. To migrate an existing deployment, build or load the new image, rerun `sudo python3 provision.py`, then run `docker compose up -d --remove-orphans`. This keeps the existing `users/` data and replaces the old launcher bind mount.

For Chrome DevTools MCP, use `sh dsh/build.sh latest browser` instead. It tags the Chromium variant as the same local workspace image. In DSH's MCP settings, configure a stdio server with `npx` and args `-y chrome-devtools-mcp@latest --headless --executablePath /usr/bin/chromium`. Test it on your host before deploying: Docker may block the namespaces Chromium needs for its sandbox. Do not disable the browser sandbox or expose a DevTools port; if sandboxed launch is unavailable, use a private browser service dedicated to that workspace instead.

## Manage users

Open `/dozzle/` to view this Compose project’s container logs. Only the **first numeric ID** in `config/allowed_ids` has access after Telegram login. Blank lines and comments do not count. To transfer access, reorder the IDs and rerun provisioning and Compose as below.

After editing `config/allowed_ids`, rerun provisioning and `docker compose up -d --remove-orphans`. New IDs receive a copy of the template; existing workspaces are never reseeded. Removing an ID drops its routes and stops its container but keeps `users/<id>/` for recovery.

New web profiles start with `dshmarket@1.88.2`. Edit [template/plugins.txt](./template/plugins.txt) to change the defaults: one pinned npm package per line, or an empty file for none. Provisioning installs them once, before the workspace starts; no image rebuild is needed. Existing profiles are not updated; users on an older, incompatible DSH Market version can update it separately.

`users/<id>/workspace/` holds that user’s files. The previous single-user `workspace/` and `dsh-config/` are not migrated or deleted. Assign any old data to its intended owner explicitly; never put credentials in the template.

Use this shared hostname for trusted collaborators. Containers have separate storage and networks, but browsers treat all workspaces as one origin.

## Cordis configuration

Edit `config/cordis/cordis.patch.yml` on the VPS. Git ignores this live file; the repo ships a [template](./config/cordis/cordis.patch.yml.example) with no overrides. Each workspace reads the live patch after its own settings. Keep credentials out of it.

For one user, edit `users/<id>/dsh-config/profiles/web/cordis.patch.yml`. A shared entry replaces that plugin’s whole `config`, not just the keys it names. See the [plugin settings catalog](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/config-catalog.md).

This deployment previously used [dsh-docker](https://github.com/devLythen/dsh-docker) by [devLythen](https://github.com/devLythen).
