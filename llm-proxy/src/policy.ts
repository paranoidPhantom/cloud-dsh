import { readdirSync, readFileSync, watch, type FSWatcher } from "node:fs";
import { dirname, join } from "node:path";
import { isUid, readRegistry } from "../../shared/identity.ts";

type Mapping = Record<string, unknown>;
type Upstream = { url: string; headers: (uid: string) => Headers };
type Route = Upstream & { model: string };
type Provider = {
  enabled: boolean;
  routes: Map<string, Route>;
  public: { displayName: string; api: string; apiKeyEnv: string; baseURL: string; models: Mapping[] };
};
type Catalog = Map<string, Provider>;
type Overrides = Map<string, boolean>;

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid proxy policy");
}

export function isMapping(value: unknown): value is Mapping {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function mapping(value: unknown, fields?: string[]): Mapping {
  check(isMapping(value));
  if (fields) check(Object.keys(value).every(key => fields.includes(key)));
  return value;
}

function text(value: unknown) {
  check(typeof value === "string" && value.trim());
  return value;
}

function upstream(value: unknown): Upstream {
  const config = mapping(value, ["baseURL", "headers"]);
  const base = new URL(text(config.baseURL));
  check(["http:", "https:"].includes(base.protocol) && !base.username && !base.password && !base.search && !base.hash);
  const fields = Object.entries(config.headers === undefined ? {} : mapping(config.headers));
  const templates = fields.map(([name, value]) => {
    const template = text(value);
    return [name, template] as const;
  });
  function headers(uid: string) {
    const result = new Headers({ "content-type": "application/json" });
    for (const [name, template] of templates) {
      const value = template.replace(/\$\{([^}]*)\}|\{uid\}/g, (_, variable) =>
        variable === undefined ? uid : text(process.env[variable]));
      result.set(name, value);
    }
    return result;
  }
  headers("123");
  return { url: base.href.replace(/\/+$/, "") + "/chat/completions", headers };
}

function parseCatalog(doc: unknown): Catalog {
  const root = mapping(doc, ["upstreams", "vproviders"]);
  const upstreams = new Map<string, Upstream>();
  for (const [id, config] of Object.entries(mapping(root.upstreams))) upstreams.set(text(id), upstream(config));
  const catalog: Catalog = new Map();
  for (const [id, config] of Object.entries(mapping(root.vproviders))) {
    check(encodeURIComponent(text(id)) === id && id !== "." && id !== "..");
    const provider = mapping(config, ["enabled", "displayName", "models"]);
    check(typeof provider.enabled === "boolean" && Array.isArray(provider.models));
    const routes = new Map<string, Route>();
    const models = provider.models.map(entry => {
      const model = mapping(entry);
      const alias = text(model.id);
      check(!routes.has(alias));
      const route = mapping(model.route, ["upstream", "model"]);
      const target = upstreams.get(text(route.upstream));
      check(target);
      routes.set(alias, { ...target, model: text(route.model) });
      const metadata: Mapping = { id: alias, name: text(model.name) };
      if (model.reasoning !== undefined) {
        check(typeof model.reasoning === "boolean");
        metadata.reasoning = model.reasoning;
      }
      for (const field of ["contextWindow", "maxTokens"]) {
        const size = model[field];
        if (size !== undefined) {
          check(typeof size === "number" && Number.isSafeInteger(size) && size > 0);
          metadata[field] = size;
        }
      }
      if (model.input !== undefined) {
        check(Array.isArray(model.input) && model.input.every(kind => kind === "text" || kind === "image"));
        metadata.input = model.input;
      }
      return metadata;
    });
    catalog.set(id, {
      enabled: provider.enabled, routes,
      public: { displayName: text(provider.displayName), api: "openai-completions", apiKeyEnv: "CLOUD_DSH_LLM_TOKEN",
        baseURL: `http://llm-proxy:8080/${id}/v1`, models },
    });
  }
  return catalog;
}

function parseOverrides(doc: unknown, catalog: Catalog): Overrides {
  const root = mapping(doc, ["vproviders"]);
  const overrides: Overrides = new Map();
  if (root.vproviders === undefined) return overrides;
  for (const [id, config] of Object.entries(mapping(root.vproviders))) {
    check(catalog.has(id));
    const { enabled } = mapping(config, ["enabled"]);
    if (enabled !== undefined) {
      check(typeof enabled === "boolean");
      overrides.set(id, enabled);
    }
  }
  return overrides;
}

export class Policy {
  private registry: Set<string> | null | undefined;
  private catalog: Catalog | null = null;
  private scopes = new Map<string, Overrides | null>();
  private watchers: FSWatcher[] = [];
  private timer: ReturnType<typeof setInterval>;

  constructor(private dir: string, private registryPath?: string) {
    const paths = new Set([dir]);
    if (registryPath) paths.add(dirname(registryPath));
    for (const path of paths) {
      try {
        const watcher = watch(path, (_, file) => {
          if (!file || file.endsWith(".config.yml") || join(path, file) === registryPath) this.reload();
        });
        watcher.on("error", () => watcher.close());
        this.watchers.push(watcher);
      } catch { /* Periodic reconciliation also covers unavailable directories. */ }
    }
    this.timer = setInterval(() => this.reload(), 10_000);
    this.reload();
  }

  reload() {
    this.registry = readRegistry(this.registryPath);
    const load = (file: string) => Bun.YAML.parse(readFileSync(join(this.dir, file), "utf8"));
    try {
      const files = readdirSync(this.dir);
      if (!files.includes("global.config.yml")) {
        this.catalog = new Map();
        this.scopes.clear();
        return;
      }
      const catalog = parseCatalog(load("global.config.yml"));
      const scopes = new Map<string, Overrides | null>();
      for (const file of files) {
        if (!file.endsWith(".config.yml")) continue;
        const uid = file.slice(0, -".config.yml".length);
        if (!isUid(uid)) continue;
        try {
          scopes.set(uid, parseOverrides(load(file), catalog));
        } catch {
          scopes.set(uid, null);
        }
      }
      this.catalog = catalog;
      this.scopes = scopes;
    } catch {
      this.catalog = null;
    }
  }

  authorize(uid: string): 403 | 503 | Catalog {
    if (this.registry === null) return 503;
    if (this.registry && !this.registry.has(uid)) return 403;
    const scope = this.scopes.get(uid);
    if (!this.catalog || scope === null) return 503;
    return new Map([...this.catalog].filter(([id, provider]) => scope?.get(id) ?? provider.enabled));
  }

  close() {
    clearInterval(this.timer);
    for (const watcher of this.watchers) watcher.close();
  }
}
