---
title: Operate the admin panel
description: Add the optional product to the core deployment, manage users and inference, and retain delegated access during upgrades.
---

To let `456` sign in, open `/admin/` as the first user in `deploy/config/allowed_ids`. Choose **Users → Admit**, enter `456` and save. The panel appends the UID, selects it and shows its inherited settings. Existing files and overrides apply again if this user was admitted before.

## Connect the optional panel

Start with a working [core deployment](/guides/deployment) on the same host. Put the trusted operator's UID first in `deploy/config/allowed_ids`. **The administrator controls upstream destinations and can direct credentials to them.** Run only trusted code in that user's workspace: scripts there share the panel's [browser origin](/architecture/networking) and can act as the signed-in user.

1. From the repository root, create an internal network and a separate product environment for a new installation:

   ```sh
   docker network create --internal cloud-dsh-admin
   cp _product/.env.example _product/.env
   ```

2. Edit `_product/.env`. Match `PUBLIC_HOST` and `IDENTITY_HEADER` in `deploy/.env`. Point `CONFIG_DIR` at the **same case-sensitive directory** as the core. The example uses `../deploy/config`. Do not copy the core project name, login secrets or upstream environment. Use a distinct product project and network per deployment. When overriding `ADMIN_NETWORK`, set the same name in both environments. Only `auth-proxy` and `admin` should join that network. Never publish port 3000.
3. Add the overlay to `deploy/.env` on Linux. Keep any other overrides in the file list.

   ```dotenv
   COMPOSE_FILE=compose.yml:../_product/proxy.compose.yml
   ```

4. Build the browser pages, start the separate product and recreate the two core consumers. Stop any old bundled panel first. Run only one policy writer.

   ```sh
   (cd _product/browser-pages && bun install --frozen-lockfile && bun run build)
   (cd _product && docker compose up -d --build)
   (cd deploy && docker compose up -d --no-deps auth-proxy controller)
   ```

5. Sign in and open `/admin/`. Confirm a second admitted UID cannot open it. Visiting the panel should not wake a workspace. From a client without login, check that the exact `/api/mcp` endpoint gives a Bearer challenge. See [connect an MCP client](/api/admin-mcp).

The product builds locally. Its overlay replaces the embedded login configuration and mounts `_product/browser-pages/dist/auth`, `dist/controller` and `dist/admin` read-only in their respective services. Rebuild pages and recreate the affected consumers after template changes. Compare login and workspace routing with the core after changing authentication settings; `_product/README.md` describes the separate product checks.

## Manage users

- **Workspace sleep:** choose **Always on** for `456` and save. `deploy/config/controller/456.config.yml` gets `sleep.enabled: false`; the controller can start the workspace without a visit. To restore all [sleep defaults](/api/controller), choose **Inherit** and clear the timeout. A blank timeout alone inherits only that setting.
- **Provider access:** choose **Allow**, **Deny** or **Inherit** per provider. Saving replaces the user's complete override set. Inherit follows global policy, which can grant access. Personal providers are separate.
- **Inference usage:** choose a period to see public model counters and expand **Upstream errors · 24h** for status and time. A missing report is different from an unreadable one. Counters can lag and missing usage is not zero consumption. See [usage](/api/usage).
- **Revoke access:** confirm removal only when active work can be interrupted. The workspace can stop; already dispatched inference can finish. Persistent files, overrides and usage remain. Remove obsolete provider overrides before revoking a user if you plan to delete those providers.

To transfer administration, [atomically replace](/api/conventions) the registry with the new operator first. Do not sort it. The panel cannot remove its own administrator. Sign-out and a registry reorder do not erase MCP grants. Revoke unwanted connections **before** transferring control. If nobody can enter the panel, repair the registry from the host; an empty, invalid or unreadable registry grants no admin access.

## Offer a model

Enable [managed inference](/guides/deployment#enable-managed-inference-optional) and supply `GATEWAY_API_KEY` to the proxy first. The editor cannot inspect that environment. A missing variable can disable the entire catalog.

1. In **Inference**, add upstream `gateway` with your HTTPS API base, for example `https://gateway.example.com/v1`. In **Headers**, enter `Authorization: Bearer ${GATEWAY_API_KEY}`. Never paste a key. If headers are hidden, saving replaces **all** of them.
2. Add provider `standard`, display name `Standard`. Select **Allow by default** only if everyone should inherit access.
3. Add model alias `fast`, display name `Fast`, upstream `gateway` and upstream model `example/fast`. Replace the example model and limits with those supported by the gateway.
4. Check **Users → Provider access** for `456`. After reload an entitled user sees **Standard** and **Fast** in DSH. See [catalog and access rules](/api/llm-proxy).

To remove an upstream, move or remove its model routes first. To delete a provider, remove its models and **all** scoped references, including retained policies of former users. Inspect those files on the host if the user is no longer selectable. Coordinate external maintenance with the single writer.

## Recover and upgrade

A save replaces one file. It does not acknowledge service reloads or preserve YAML comments. If a revision changed, choose **Refresh**, compare the new values and reapply the intended edit. For an unavailable section, check its file, permissions and syntax instead of overwriting it with defaults. See [administration failures](/contracts/administration#errors).

From `_product/`, use `docker compose logs admin` to inspect the service, `docker compose up -d --build` to rebuild it or `docker compose down` to stop it. Keep the project name and **`mcp-oauth` volume** stable. Back up that private volume consistently with the writer stopped. An implementation change can [migrate the database](/contracts/admin-mcp#replacement-and-persisted-format); verify existing connections and revocations after cutover. Do not remove the volume during an upgrade.

While the panel is stopped, its routes are unavailable; ordinary workspace routing remains independent. To remove the integration, remove the overlay from `deploy/.env` and recreate `auth-proxy` and `controller` with the core configuration. Neither project owns the shared network.
