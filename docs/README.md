# cloud-dsh documentation

Start with the [specification index](content/index.md). The site is a standalone [Docus](https://docus.dev/en/getting-started/installation) project. Run these commands from `docs/` with Node.js 26 and Bun 1.4.4:

```sh
bun install --frozen-lockfile
bun run dev
```

Open the local URL printed by Nuxt. Edit Markdown under `content/api/`, `content/guides/` or `content/implementation/`. Use `title` and `description` in frontmatter for documentation pages. Docus renders the title as the page heading. Use links like `[Workspace policy](/api/controller)` so Nuxt can add the deployment prefix.

## Generate the static site

Run `bun run generate` to build for `/`. To reproduce the GitHub Pages build locally:

```sh
NUXT_APP_BASE_URL=/cloud-dsh/ NUXT_SITE_URL=https://paranoidphantom.github.io bun run generate
```

The static site is in `.output/public/`. Keep generated files out of Git.

## Publish to GitHub Pages

Set **Settings → Pages → Source** to **GitHub Actions**. The [Documentation workflow](../.github/workflows/docs.yml) runs on changes to `docs/` or the workflow on `master`, or manually from Actions. It publishes only `.output/public/` to [the project site](https://paranoidphantom.github.io/cloud-dsh/).

The site is public even though the repository is private. Treat all content, including implementation notes, as public. Never include real credentials or personal data.
