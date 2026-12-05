[![AI:W WRITE](https://img.shields.io/badge/AI-WRITE-grey?style=flat&logoSize=auto&labelColor=13171f)](https://0rwx.com)

# DSH behind Telegram login

Run the DeepSeek Harness web interface with a persistent workspace. Traefik manages HTTPS; oauth2-proxy admits only Telegram users you list.

`Browser → Traefik (HTTPS) → oauth2-proxy:4180 (Telegram login and allowlist) → dsh:3080`

## Quickstart

Use Docker Compose 2.23.1 or newer. Point your hostname at the server and leave TCP ports 80 and 443 open for Traefik.

```sh
git clone --recurse-submodules https://github.com/paranoidPhantom/cloud-dsh.git && cd cloud-dsh
cp .env.example .env && chmod 600 .env
cp config/allowed_ids.example config/allowed_ids
mkdir -p dsh-config workspace && sudo chown 1000:1000 dsh-config workspace
```

1. Fill in `.env` using the [template](./.env.example). Set `PUBLIC_HOST` once, e.g. `dsh.example.com`. For that host, register `https://dsh.example.com` and `https://dsh.example.com/oauth2/callback` in @BotFather.
2. Replace the sample in `config/allowed_ids` with one numeric Telegram user ID per line.
3. Run `docker compose up -d --build`. Open `https://<host>/start` and sign in with Telegram. DSH sets its own session cookie and redirects to `/`. Bookmark `/start` for new browsers or expired sessions.

## Cordis configuration

Edit `dsh-config/profiles/web/cordis.patch.yml` for the web profile; it reloads automatically. For shared overrides, use `dsh-config/cordis.patch.yml`, which takes precedence. Both paths are already mounted. See the [plugin settings catalog](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/config-catalog.md).

This deployment uses [dsh-docker](https://github.com/devLythen/dsh-docker) by [devLythen](https://github.com/devLythen).
