# cloud-dsh documentation

Start with the [product overview](content/index.md). The site is a standalone [Docus](https://docus.dev/en/getting-started/installation) project. Run these commands from `docs/` with Node.js 26 and Bun 1.4.4:

```sh
bun install --frozen-lockfile
bun run dev
```

Open the local URL printed by Nuxt. Use `title` and `description` in frontmatter for documentation pages. Docus renders the title as the page heading. Use links like `[Workspace policy](/api/controller)` so Nuxt can add the deployment prefix. In repository READMEs use relative links to Markdown files instead.

## Choose the authoritative page

- [Index](content/index.md): capabilities, limitations and reader pathways.
- [Architecture](content/architecture/overview.md): how the current components work, their responsibilities, rationale and replacement checklists.
- [Contracts](content/contracts/overview.md): interoperable behavior at both ends of a boundary, including file and lifecycle protocols. Keep scenario IDs stable and unique. Specify preconditions, action and observable results, including failure and recovery.
- [API](content/api/conventions.md): public configuration and business interfaces. Link to these schemas from contracts rather than maintaining a second definition.
- [Guides](content/guides/deployment.md): operator and integration tasks.

Check changes against source, deployment configuration and tests. Distinguish a required result from a reference implementation detail or a test timeout. Update both sides' links and the contract map when moving a boundary. See [repository conventions](../AGENTS.md).

## Generate the static site

Run `bun run generate` to build for `/`. To reproduce the GitHub Pages build locally:

```sh
NUXT_APP_BASE_URL=/cloud-dsh/ NUXT_SITE_URL=https://paranoidphantom.github.io bun run generate
```

The static site is in `.output/public/`. Confirm each content page is generated and reachable, check internal links and heading fragments against the rendered pages, and review examples and navigation. Keep generated files out of Git.

## Publish to GitHub Pages

Set **Settings → Pages → Source** to **GitHub Actions**. The [Documentation workflow](../.github/workflows/docs.yml) runs on changes to `docs/` or the workflow on `master`, or manually from Actions. It publishes only `.output/public/` to [the project site](https://paranoidphantom.github.io/cloud-dsh/).

The site is public even though the repository is private. Treat all content, including implementation notes, as public. Never include real credentials or personal data.
