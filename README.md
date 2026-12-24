[![AI:X EXECUTE](https://img.shields.io/badge/AI-EXECUTE-grey?style=flat&logoSize=auto&labelColor=13171f)](https://0rwx.com)

# cloud-dsh

Run a persistent DeepSeek Harness (DSH) workspace for each admitted user. The [reference stack](deploy/compose.yml) uses Telegram sign-in on one HTTPS hostname. Managed inference is optional.

The controller starts workspaces on demand, routes users to DSH and coordinates idle sleep and scheduled wakes. The optional LLM proxy manages shared model access and records usage. Policy can come from files, your own application or the separate admin panel.

## Run the reference stack

Start with the [deployment guide](docs/content/guides/deployment.md). Copy [deploy/.env.example](deploy/.env.example) to `deploy/.env`, configure sign-in and list admitted user IDs in `deploy/config/allowed_ids`. Follow the [image pull instructions](docs/content/guides/distribution.md#pull-a-release) for the matching private images. Pull the workspace image separately: the controller creates workspaces on demand.

The [optional admin panel](_product/README.md) builds locally and runs as a separate Compose project. When enabled, the first nonblank UID in `deploy/config/allowed_ids` controls `/admin/` and can change inference destinations. Only the controller should have access to the Docker socket. Workspaces have separate storage and networks but share a browser origin. Use this setup only for trusted collaborators.

## Develop and test

- [Controller](controller/): manages workspace containers, routes, sleep and scheduled wakes.
- [Workspace image](workspace-image/): runs DSH and supervises compiled core replacements.
- [LLM proxy](llm-proxy/): controls managed model access and records usage.
- [Admin panel](_product/): manages admission, sleep and inference policies through the documented files.

Run `bun test` from the repository root for core tests. Run [product tests](_product/README.md#manage-independently) separately in `_product/`. The [Docker integration checks](.github/workflows/images.yml) require candidate images and run separately.

## Documentation

- [Product overview](docs/content/index.md), [configuration API](docs/content/api/conventions.md) and [business integration](docs/content/guides/integrating-business-logic.md)
- [Architecture and existing test coverage](docs/content/architecture/overview.md)
- [Service contracts and black-box compatibility scenarios](docs/content/contracts/overview.md)
- [Build and maintain the documentation](docs/README.md)
