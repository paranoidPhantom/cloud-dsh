# Local admin panel

Build and operate the panel as its own Compose project on the core Docker host. It uses the [shared files](../docs/content/api/conventions.md) and the standard auth proxy. The core image workflow does not build or publish it.

## Connect once

1. Set up the [core deployment](../docs/content/implementation/deployment.md). Put the trusted operator's UID first in `deploy/config/allowed_ids`. This account controls upstream destinations and must be trusted with proxy credentials. Do not run untrusted code in its workspace: the browser origin is shared.
2. From the repository root, create a dedicated internal network and product environment:

   ```sh
   docker network create --internal cloud-dsh-admin
   cp _product/.env.example _product/.env
   ```

3. Edit `_product/.env`. Match `PUBLIC_HOST` and `IDENTITY_HEADER` in `deploy/.env`. `CONFIG_DIR` must point to the same case-sensitive config directory as the core stack. Do not copy the core project name, login secrets or upstream credentials. For multiple deployments, use a distinct project name and network per deployment and set the same `ADMIN_NETWORK` in both environments.
4. Add this line to `deploy/.env` on Linux. If you already use other overrides, keep them in the file list.

   ```dotenv
   COMPOSE_FILE=compose.yml:../_product/proxy.compose.yml
   ```

5. From the repository root, build the standalone browser pages, then build the panel locally and apply the opt-in routes and templates to the core stack:

   ```sh
   (cd _product/browser-pages && bun install --frozen-lockfile && bun run build)
   (cd _product && docker compose up -d --build)
   (cd deploy && docker compose up -d --no-deps auth-proxy controller)
   ```

   If upgrading from the bundled panel, stop the old core `admin` container before starting the new one. Never run two policy writers against the same files.

Sign in and open `/admin/`. Check that a second admitted UID cannot open the panel. Only the auth proxy and `admin` should join the external network. Never expose port 3000: the panel trusts the proxy to overwrite the identity header. The proxy override replaces the embedded auth YAML; rerun the Compose test after changing core login settings.

## Manage independently

From `_product/`, run `docker compose up -d --build` after product changes, `docker compose logs admin` to inspect logs, or `docker compose down` to stop the product. Neither stack owns the network. While the product is stopped, the admin route is unavailable; workspace routing remains independent. To remove the integration, drop the proxy override from `deploy/.env` and recreate `auth-proxy` and `controller`.

The browser-page build writes self-contained HTML to `browser-pages/dist/auth`, `browser-pages/dist/controller` and `browser-pages/dist/admin`. Compose mounts these directories read-only into their respective consumers. Rebuild the pages after source changes and recreate the affected services. The core-only Compose project retains its original templates and does not require the browser-page build.

For development checks, first build the browser pages as in step 5, then run `bun install --frozen-lockfile`, `bun test` and `bun run build` in `_product/`. Tests render both Compose projects with disposable configuration and do not start containers. Run `bun run dev` in `browser-pages/` to view the separate example-only preview on localhost; it is not served by Compose.
