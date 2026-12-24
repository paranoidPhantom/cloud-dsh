# Working on cloud-dsh

Start with [docs/content/index.md](docs/content/index.md). Read only the pages relevant to the task. See [docs/README.md](docs/README.md) to build and check the documentation site.

## Implementation and verification

The core services live in `controller/`, `workspace-image/` and `llm-proxy/`. Shared code lives in `shared/`. The reference stack is `deploy/compose.yml`. The optional admin panel and its MCP integration live in `_product/` and deploy independently.

1. Audit producers, consumers, deployment settings and tests. Record discrepancies explicitly; do not convert intent or incidental implementation details into guarantees.
2. Agree on interface changes with the owner. Update the [service contract map](docs/content/contracts/overview.md), affected contracts and public API, and link from each component's replacement checklist.
3. Derive behavioral checks from observable scenarios. Run `bun test` from the repository root for core changes and follow the [product instructions](_product/README.md) for product checks. Verify the full stack separately on a disposable Docker host. Keep documentation-only changes separate from implementation and deployment changes.

Keep unresolved choices explicit. Ask before turning them into requirements. When a decision changes, update its authoritative page and any affected examples or links.

## Writing the documentation

- Keep `docs/content/index.md` focused on product behavior, limits and navigation. A business logic developer should need only `api/` and `guides/`. Keep deployment and operational procedures in guides.
- Define public configuration and business interfaces once in `api/`. Define normative service exchanges once in `contracts/`, referring to the public schemas as needed. Cover ownership, addressing, formats, trust, timing, ordering, failure and recovery. Use MUST, SHOULD and MAY consistently; call out unspecified behavior.
- Give each black-box scenario a stable unique ID, preconditions, actions and externally observable results. A replacement changes launch or deployment configuration only, not fixtures, neighbors or assertions. Do not require production imports, private APIs or language-specific hooks.
- Describe the actual implementation and evidence for decisions in `architecture/`. Link every provided and consumed contract from the component's replacement checklist. Use site paths like `/api/controller` for internal links, without `.md` or the GitHub Pages prefix.
- Start with a task and a small, usable example. Show the filename, the change, and what the user observes. Follow with precise defaults, exceptions and failure behavior. Use consistent examples across pages.
- Use native Cordis patches and pi-ai model fields. Check the pinned DSH release before relying on upstream behavior. Distinguish existing test coverage from compatibility scenarios.
- Keep examples free of real credentials and personal data. Do not put product-specific policy into the core.

## Design boundaries

- Target Bun and TypeScript for project code. Bun AOT is essential for workspace startup and memory. Third-party tooling can keep its required runtimes.
- Keep the workspace image, controller and optional LLM proxy independently usable. A reference deployment connects them. The optional admin panel consumes the same documented interfaces as any other policy writer.
- The controller owns Docker access. The proxy owns inference credentials and enforces access. The workspace reports presence and displays status; it does not enforce entitlements.
- Avoid unnecessary machinery. See [architecture](docs/content/architecture/overview.md) for scope and [compilation](docs/content/architecture/compilation.md) for the runtime tradeoffs.
