---
title: Reference deployment
description: Connect authenticated ingress, isolated workspaces and optional managed inference on a single host.
---

A minimal operator setup supplies one public hostname and Telegram OIDC settings, admits users, and starts the stack. No inference credentials, per-user policy files or administrative application are required.

## Prepare the reference stack

Use `deploy/compose.yml`, not the prototype at the repository root. Resolve the [API paths](/api/conventions) relative to `deploy/`. Use a case-sensitive filesystem. The stack targets one Linux amd64 Docker host and [pre-pulled images](/implementation/distribution).

1. Copy `deploy/.env.example` to `deploy/.env`. Set the project name, one coordinated image tag, public host, certificate contact, Telegram client settings and a fresh cookie secret. Register `https://<PUBLIC_HOST>/oauth2/callback` with the identity provider. Keep `.env` private.
2. Create `deploy/config/controller/` and `deploy/config/llm-proxy/`. Create `deploy/config/allowed_ids` with one admitted UID per line. Replace this file atomically inside the existing directory when changing admission. Do not mount the file individually.
3. For managed inference only, set `COMPOSE_PROFILES=llm-proxy` in `.env`. Supply the [catalog](/api/llm-proxy) and put referenced upstream credentials in `deploy/llm-proxy.env`, not the shared `.env`. Leave `COMPOSE_PROFILES` empty otherwise. Enabling the profile alone from the command line does not set the controller's `LLM_PROXY_SERVICE`.
4. From `deploy/`, validate the configuration with `docker compose config --quiet`. Do not share rendered configuration containing secrets. Verify all candidate images and the [integration checks](/implementation/distribution) on a disposable host before deploying.

Keep `users/`, `state/` and `secrets/` on persistent storage. Back up the deployment key privately. Mount only the key directory read-only in the proxy. The controller creates the key when managed inference is enabled. Neither service needs registry credentials to pull images.

## Traffic boundaries

L1 Traefik terminates public HTTPS. The authentication proxy handles OIDC and supplies a verified [UID](/api/conventions#identify-users-consistently). Configure the trusted identity header so an alternative authenticator can supply the same contract. Ignore client-supplied identity headers. L2 Traefik routes by that identity using [controller-published routes](/implementation/controller#routing).

Keep the default sign-in and waking HTML in separate replaceable files. The auth proxy serves sign-in; the controller serves waking. Neither requires a dedicated application container.

The reference sign-in template is `deploy/auth/sign_in.html`. The [controller](/implementation/controller#deployment-settings) serves `controller/templates/waking.html`. Set `IDENTITY_HEADER` consistently for authentication and routing. L2 binds only to its address on the private transit network. Choose a free `TRANSIT_PREFIX` if the default subnet conflicts with host networks.

## Isolation requirements

- Use a separate Docker network per workspace. L2 and the optional proxy need access to those workspaces without making the trusted ingress or other users' services reachable from a workspace.
- Only the controller manages Docker. Keep its privileged operations separate from the narrow wake surface. Do not expose Docker access through workspaces, the proxy or the policy application.
- Mount only each user's own files and reports. Keep route publication, the deployment key, upstream credentials and the full configuration directories outside workspace control.
- Preserve outbound internet access for personal providers. A workspace can run arbitrary user code. Never rely on a hidden plugin or a read-only UI for authorization.
- Keep the single-hostname model. Docker network separation does not provide distinct browser origins. Document that limitation for operators.

Use the shared [access registry](/api/conventions#admit-or-revoke-a-user) in the reference stack. Do not assume reloading the auth proxy closes existing connections. Verify revocation with an open tab, a pending scheduled wake and a previously issued proxy token.
