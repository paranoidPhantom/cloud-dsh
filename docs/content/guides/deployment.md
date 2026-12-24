---
title: Deploy on one Docker host
description: Configure Telegram sign-in, admit the first user and start the reference Compose stack with optional managed inference.
---

Start with one hostname and one admitted Telegram ID. The first visit shows sign-in, then a waiting page while the workspace starts. No per-user policy, admin panel or shared inference credentials are required.

Use a Linux amd64 Docker host with Compose, case-sensitive persistent storage and access to the [private images](/guides/distribution). Point the public hostname at the host and make TCP ports 80 and 443 available to ingress. The controller needs the local Docker socket. Use this single-origin setup with trusted collaborators; review the [network and browser trust boundaries](/architecture/networking).

## Configure the host

From the repository root on a **new** deployment:

```sh
cd deploy
cp .env.example .env
mkdir -p config/controller config/llm-proxy users runtime state secrets routes
```

Run the remaining commands from `deploy/`. Keep `.env` private. Edit the values from `deploy/.env.example`:

| Setting | What to supply |
| --- | --- |
| `COMPOSE_PROJECT_NAME` | A stable project name, default example `cloud-dsh`. The controller uses it to find the project's services and managed resources. |
| `IMAGE_TAG` | One published version or `sha-<full commit>` for all cloud-dsh images. |
| `PUBLIC_HOST`, `ACME_EMAIL` | A hostname such as `dsh.example.com` without scheme or path, and the certificate contact address. |
| `TELEGRAM_CLIENT_ID`, `TELEGRAM_CLIENT_SECRET` | Credentials for the Telegram OIDC client. Register `https://dsh.example.com/oauth2/callback` using your actual hostname. |
| `COOKIE_SECRET` | A fresh secret for browser sessions, for example 32 random bytes encoded as URL-safe base64. Keep it separate from the Telegram secret. |
| `IDENTITY_HEADER` | Leave `X-Forwarded-Email` unless changing the [verified identity handoff](/contracts/identity) consistently across services. |
| `TRANSIT_PREFIX` | Default `172.30.240`. If `172.30.240.0/24` conflicts with another network, choose the first three octets of a free `/24`. |
| `COMPOSE_PROFILES` | Leave empty for personal providers only. Set to `llm-proxy` for managed inference. |

Create `deploy/config/allowed_ids` with your own Telegram ID in place of `123`:

```text
123
```

Keep the first nonblank entry for the trusted administrator if you plan to enable the panel. Make the file readable by the auth proxy as well as the core services. For later changes, [replace the complete file atomically](/api/conventions) inside the same mounted directory. Do not mount the file individually. An empty list [revokes everyone](/contracts/admission).

## Enable managed inference (optional)

1. Set `COMPOSE_PROFILES=llm-proxy` in `deploy/.env`. Compose also passes this value to the controller as a single service name. Using only `--profile llm-proxy` does not supply that value.
2. Publish the [managed catalog](/api/llm-proxy) in `deploy/config/llm-proxy/global.config.yml`. Supply referenced upstream credentials such as `GATEWAY_API_KEY` in `deploy/llm-proxy.env`, **not** in the shared `.env` or workspace configuration.
3. Keep `deploy/secrets/` private and persistent. The controller creates `workspace.key`; the proxy mounts its directory read-only. Back it up privately. Each workspace gets its own [inference credential](/contracts/inference-auth) at provisioning.

## Start and sign in

Validate the configuration without printing resolved secrets:

```sh
docker compose config --quiet
```

[Pull the release](/guides/distribution#pull-a-release), **including the separate workspace image**. Then run:

```sh
docker compose up -d --wait --wait-timeout 120
docker compose ps
```

Open `https://dsh.example.com/` using your hostname. Sign in with the admitted account. The waiting page reloads when the [workspace route](/contracts/routing) is usable. A healthy controller alone does not mean a workspace has started. If the waiting page persists, check `docker compose logs controller workspace-router` and confirm that the selected workspace tag exists locally.

Keep `config/`, `users/`, `state/`, `secrets/` and the `letsencrypt` volume across updates. See [storage and recovery](/architecture/storage) before moving the project. Changing the workspace image or provisioning environment does not replace a running workspace immediately; the controller checks it on the next start.

## Customize the browser pages

The auth proxy serves `deploy/auth/sign_in.html`. The controller image includes `controller/templates/waking.html`; `WAKE_TEMPLATE` selects a different path inside the container. Keep the two pages separate: sign-in returns the user to the requested URL, while the waiting page polls for readiness.

For the optional panel and its replacement pages, follow [administration setup](/guides/administration). That setup builds the panel separately and mounts generated HTML read-only into the auth proxy, controller and panel. The core stack needs no browser-page build.
