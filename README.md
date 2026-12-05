[![AI:W WRITE](https://img.shields.io/badge/AI-WRITE-grey?style=flat&logoSize=auto&labelColor=13171f)](https://0rwx.com)

# DSH behind Telegram login

Cloud DSH hosts the DeepSeek Harness web interface behind Telegram login, with an explicit user allowlist and a persistent workspace.

## Setup

Replace `REPO_URL` with this repository’s clone URL.

```sh
git clone --recurse-submodules REPO_URL cloud-dsh && cd cloud-dsh
cp .env.example .env && chmod 600 .env
cp config/allowed_ids.example config/allowed_ids
mkdir -p dsh-config workspace
sudo chown 1000:1000 dsh-config workspace
```

Edit `.env` and replace the example entry in `config/allowed_ids` with the numeric Telegram user IDs you allow.

| Configuration option | Description | Default or requirement |
| --- | --- | --- |
| `TELEGRAM_CLIENT_ID` | Identifies your Telegram login application. | Required |
| `TELEGRAM_CLIENT_SECRET` | Authenticates your application to Telegram. | Required |
| `PUBLIC_HOST` | Public DSH hostname without scheme. | Required |
| `COOKIE_SECRET` | Protects the proxy’s session cookies. | Required |
| `LISTEN_PORT` | Localhost port for incoming connections. | `4180` |
| `OAUTH2_PROXY_VERSION` | Selects the proxy image tag. | `latest` |
| `config/allowed_ids` | One numeric ID per line. | Required file |

In @BotFather, register `https://<host>` and `https://<host>/oauth2/callback`, replacing `<host>` with `PUBLIC_HOST`.

Point your HTTPS reverse proxy at `http://127.0.0.1:4180`. If you change `LISTEN_PORT`, use that port instead. Preserve the original `Host` and `Origin` headers and allow WebSocket connections.

## Run

```sh
docker compose up -d --build
docker compose logs dsh
```

Visit `https://<host>` and sign in with Telegram. In the same browser, open the one-time URL from the DSH logs to start your DSH session. Keep that URL private.

## Update dsh-docker

```sh
git submodule update --remote dsh-docker
docker compose up -d --build
```

After verifying the update, record the new submodule revision:

```sh
git add dsh-docker && git commit -m "Update dsh-docker"
```
