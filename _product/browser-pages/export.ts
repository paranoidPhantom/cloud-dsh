import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { pages } from "./.vite-build/pages.js";

for (const [filename, html] of Object.entries(pages)) {
  const path = `dist/${filename}`;
  await mkdir(dirname(path), { recursive: true });
  await Bun.write(path, html);
}
