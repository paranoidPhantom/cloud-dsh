import { readKey } from "../../shared/token.ts";
import { createProxy, idleTimeout, maxRequestBodySize } from "./proxy";

const proxy = createProxy({
  dir: process.env.CONFIG_DIR ?? "/config/llm-proxy",
  key: readKey(process.env.KEY_PATH ?? "/run/cloud-dsh/llm.key"),
  registry: process.env.ALLOWED_IDS_PATH,
});

const server = Bun.serve({ port: 8080, idleTimeout, maxRequestBodySize, fetch: proxy.fetch });

async function shutdown() {
  await server.stop();
  proxy.close();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
