# Working on the cloud-dsh rewrite

Start with [docs/content/index.md](docs/content/index.md). It indexes the target behavior, the design behind it, and verification gates. Read only the pages relevant to the task. See [docs/README.md](docs/README.md) to build the documentation site.

## Current phase: specification

The root README, Compose stack, `controller/`, `dsh/`, and tests describe the **prototype**. They are evidence of existing behavior, not the requirements for the rewrite. The new specs should stand on their own. Consult old material only when needed to resolve a concrete question. Do not infer that a documented feature already works.

1. Agree on the external contracts in `docs/content/api/` with the owner.
2. Specify how the components satisfy those contracts in `docs/content/implementation/`.
3. Review the specs, derive behavioral tests, then implement. Do not start the rewrite, change the deployment, or remove prototype files during documentation work.

Keep unresolved choices explicit. Ask before turning them into requirements. When a decision changes, update its authoritative page and any affected examples or links.

## Writing the specs

- Write for two readers. A business logic developer should need only the API reference and guides. A core developer also needs the implementation notes.
- Define each public contract once, in `docs/content/api/`. Link to it from the implementation spec. Use site paths like `/api/controller` for internal links, without `.md` or the GitHub Pages prefix. Keep container internals and algorithms out of the API reference.
- Start with a task and a small, usable example. Show the filename, the change, and what the user observes. Follow with precise defaults, exceptions and failure behavior. Use consistent examples across pages.
- Use native Cordis patches and pi-ai model fields. Check the chosen DSH release before relying on upstream behavior. Distinguish verified behavior from proposed integration techniques.
- Keep examples free of real credentials and personal data. Do not put product-specific policy into the core.

## Design boundaries

- Target Bun and TypeScript for project code. Bun AOT is essential for workspace startup and memory. Third-party tooling can keep its required runtimes.
- Keep the workspace image, controller and optional LLM proxy independently usable. A reference deployment connects them. The admin panel comes later and consumes the same documented interfaces as any other policy writer.
- The controller owns Docker access. The proxy owns inference credentials and enforces access. The workspace reports presence and displays status; it does not enforce entitlements.
- Favor removing unnecessary machinery over porting every prototype feature. See [architecture](docs/content/implementation/architecture.md) for scope and [compilation](docs/content/implementation/compilation.md) for the runtime tradeoffs.
