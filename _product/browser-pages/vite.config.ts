import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  appType: "mpa",
  build: {
    ssr: "pages.tsx",
    outDir: ".vite-build",
  },
  plugins: [
    tailwindcss(),
    {
      name: "browser-preview",
      configureServer(server) {
        server.middlewares.use(async (request, response, next) => {
          const path = new URL(request.url ?? "/", "http://localhost").pathname;
          if (request.method !== "GET" || (path !== "/" && !path.endsWith(".html"))) {
            return next();
          }

          try {
            const { renderPage } = await server.ssrLoadModule("/preview.tsx");
            const html = renderPage(path === "/" ? "index.html" : path.slice(1));
            if (!html) return next();

            response.setHeader("Content-Type", "text/html; charset=utf-8");
            response.end(html);
          } catch (error) {
            next(error);
          }
        });
      },
    },
  ],
});
