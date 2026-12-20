import { afterEach, beforeEach, expect, test } from "bun:test";
import { issueToken } from "../../shared/token.ts";
import { mkdtempSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProxy } from "../src/proxy";

const key = Buffer.alloc(32, 7);
const model = { id: "fast", name: "Fast", contextWindow: 128000, maxTokens: 8192, input: ["text"] };
const path = "/standard/v1/chat/completions";
const usage = {
  prompt_tokens: 26, completion_tokens: 12,
  prompt_tokens_details: { cached_tokens: 18, cache_write_tokens: 5 },
  completion_tokens_details: { reasoning_tokens: 6 },
};
let dir: string;
let proxy: ReturnType<typeof createProxy>;
let upstream: ReturnType<typeof Bun.serve>;
let respond: (request: Request) => Response | Promise<Response>;
let calls: { url: string; headers: Headers }[];

function publish(file: string, text: string) {
  writeFileSync(join(dir, "pending"), text);
  renameSync(join(dir, "pending"), join(dir, file));
}

function send(url = "/vproviders", uid = "123", body?: unknown, headers: Record<string, string> = {}) {
  return proxy.fetch(new Request(`http://workspace.invalid${url}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${issueToken(key, uid)}`, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  }));
}

function snapshot() {
  proxy.flush();
  return Bun.YAML.parse(readFileSync(join(dir, "123.usage.yml"), "utf8")) as any;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "llm-proxy-"));
  calls = [];
  respond = () => Response.json({ model: "example/fast", usage });
  upstream = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(req) {
    calls.push({ url: req.url, headers: new Headers(req.headers) });
    return respond(req);
  } });
  publish("allowed_ids", "123\n456\n");
  publish("global.config.yml", `
upstreams:
  gateway:
    baseURL: http://127.0.0.1:${upstream.port}/v1
    headers:
      Authorization: Bearer test-only
      FUN_USER_ID: Bearer {uid}
vproviders:
  standard:
    enabled: true
    displayName: Standard
    models:
      - id: fast
        name: Fast
        contextWindow: 128000
        maxTokens: 8192
        input: [text]
        route: { upstream: gateway, model: example/fast }
`);
  proxy = createProxy({ dir, key, registry: join(dir, "allowed_ids") });
});

afterEach(() => {
  proxy.close();
  upstream.stop(true);
  rmSync(dir, { recursive: true });
});

test("health is public; authenticated discovery returns only public metadata", async () => {
  expect((await proxy.fetch(new Request("http://localhost/healthz"))).status).toBe(200);
  expect((await proxy.fetch(new Request("http://localhost/vproviders"))).status).toBe(401);
  expect((await send(path, "123", { model: "fast" }, { authorization: "Bearer invalid" })).status).toBe(401);
  const response = await send();
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ providers: { standard: {
    api: "openai-completions", displayName: "Standard", apiKeyEnv: "CLOUD_DSH_LLM_TOKEN",
    baseURL: "http://llm-proxy:8080/standard/v1", models: [model],
  } } });
  expect(calls).toHaveLength(0);
});

test("discovery preserves boolean reasoning and rejects other types", async () => {
  const file = "global.config.yml";
  const original = readFileSync(join(dir, file), "utf8");
  for (const reasoning of [false, true, "true"]) {
    publish(file, original.replace("name: Fast", `name: Fast\n        reasoning: ${JSON.stringify(reasoning)}`));
    proxy.reload();
    const response = await send();
    if (typeof reasoning === "string") expect(response.status).toBe(503);
    else expect((await response.json()).providers.standard.models).toEqual([{ ...model, reasoning }]);
  }
});

test("live admission and policy fail closed, with isolated scoped failures and recovery", async () => {
  publish("allowed_ids", "456\n");
  proxy.reload();
  expect((await send()).status).toBe(403);
  expect((await send(path, "123", { model: "fast" })).status).toBe(403);
  publish("allowed_ids", "../invalid");
  proxy.reload();
  expect((await send()).status).toBe(503);
  publish("allowed_ids", "123\n456");
  publish("123.config.yml", "vproviders: { standard: { enabled: false } }");
  proxy.reload();
  expect(await (await send()).json()).toEqual({ providers: {} });
  expect((await send(path, "123", { model: "fast" })).status).toBe(404);
  for (const text of ["[", "vproviders: { standard: { models: [] } }", "vproviders: { absent: { enabled: true } }"]) {
    publish("123.config.yml", text);
    proxy.reload();
    expect((await send()).status).toBe(503);
    expect((await send("/vproviders", "456")).status).toBe(200);
  }
  rmSync(join(dir, "123.config.yml"));
  proxy.reload();
  expect((await send()).status).toBe(200);
  expect((await send(path, "123", {})).status).toBe(400);
  expect((await send(path, "123", { model: "example/fast" })).status).toBe(404);
  publish("global.config.yml", "[");
  proxy.reload();
  expect((await send()).status).toBe(503);
  rmSync(join(dir, "global.config.yml"));
  publish("123.config.yml", "vproviders: { standard: { enabled: true } }");
  proxy.reload();
  expect(await (await send()).json()).toEqual({ providers: {} });
  expect(calls).toHaveLength(0);
  proxy.flush();
  expect(await Bun.file(join(dir, "123.usage.yml")).exists()).toBe(false);
});

test("only configured destination, credentials and UID reach upstream; preserve response model", async () => {
  const body = { model: "fast", messages: [{ role: "user", content: "hello" }] };
  let received: unknown;
  respond = async req => {
    received = await req.json();
    return Response.json({ model: "example/fast", usage });
  };
  const res = await send(path, "123", body, { FUN_USER_ID: "wrong", cookie: "private" });
  expect(await res.json()).toEqual({ model: "example/fast", usage });
  expect(received).toEqual({ ...body, model: "example/fast" });
  expect(new URL(calls[0].url).pathname).toBe("/v1/chat/completions");
  expect(calls[0].headers.get("authorization")).toBe("Bearer test-only");
  expect(calls[0].headers.get("FUN_USER_ID")).toBe("Bearer 123");
  expect(calls[0].headers.has("cookie")).toBe(false);
  expect(snapshot().daily.vproviders.standard.fast).toEqual({
    requests: 1, missingUsage: 0, input: 26, output: 12, cacheRead: 18, cacheWrite: 5, reasoning: 6,
  });
});

test("live SSE forwards before completion; repeated reports counted once despite revocation", async () => {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  let options: unknown;
  const first = 'data: {"model":"example/fast","usage":null}\r\n\r\n';
  respond = async req => {
    options = (await req.json()).stream_options;
    return new Response(new ReadableStream({ start(controller) {
      stream = controller;
      controller.enqueue(Buffer.from(first));
    } }), { headers: { "content-type": "text/event-stream" } });
  };
  const res = await send(path, "123", { model: "fast", stream: true, stream_options: { include_usage: false } });
  const reader = res.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toBe(first);
  expect(options).toEqual({ include_usage: true });
  publish("allowed_ids", "");
  proxy.reload();
  const last = `data: ${JSON.stringify({ usage })}\n\n`;
  const rest = last + last + 'data: {"usage":{"prompt_tokens":1,"completion_tokens":1},"text":"' + "x".repeat(1048576) + '"}\n\ndata: [DONE]\n\n';
  stream.enqueue(Buffer.from(rest));
  stream.close();
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  expect(Buffer.concat(chunks).toString() === rest).toBe(true);
  expect(snapshot().allTime.vproviders.standard.fast.input).toBe(26);
});

test("HTTP errors relayed intact, stored once and truncated only in history", async () => {
  const body = "é".repeat(33000);
  respond = () => new Response(body, { status: 429, headers: { "set-cookie": "private" } });
  const res = await send(path, "123", { model: "fast" });
  expect(res.status).toBe(429);
  expect(await res.text()).toBe(body);
  expect(calls).toHaveLength(1);
  const data = snapshot();
  expect(data.errors).toHaveLength(1);
  expect(data.errors[0]).toEqual({ timestamp: expect.any(Number), status: 429, model: "fast",
    vprovider: "standard", body: "é".repeat(32768), truncated: true });
  expect(data.daily.vproviders.standard.fast.missingUsage).toBe(1);
});

test("no redirect follow; transport failure counted without HTTP error record", async () => {
  respond = () => new Response("redirect", { status: 307, headers: { location: "/second" } });
  await (await send(path, "123", { model: "fast" })).text();
  expect(calls).toHaveLength(1);
  await upstream.stop(true);
  expect((await send(path, "123", { model: "fast" })).status).toBe(502);
  const data = snapshot();
  expect(data.allTime.vproviders.standard.fast.requests).toBe(2);
  expect(data.errors.some((error: { status: number }) => error.status === 502)).toBe(false);
});

test("policy rechecked after the request body arrives", async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const pending = proxy.fetch(new Request(`http://localhost${path}`, {
    method: "POST", headers: { authorization: `Bearer ${issueToken(key, "123")}` },
    body: new ReadableStream({ start(c) { controller = c; } }),
  }));
  publish("allowed_ids", "");
  proxy.reload();
  controller.enqueue(Buffer.from('{"model":"fast"}'));
  controller.close();
  expect((await pending).status).toBe(403);
  expect(calls).toHaveLength(0);
});

for (const reported of [false, true]) test(`stream cancellation settles once (report received: ${reported})`, async () => {
  const stopped = Promise.withResolvers<void>();
  respond = req => {
    req.signal.addEventListener("abort", () => stopped.resolve());
    return new Response(new ReadableStream({
      start(c) { c.enqueue(Buffer.from(`data: ${JSON.stringify({ usage: reported ? usage : null })}\n\n`)); },
      cancel() { stopped.resolve(); },
    }), { headers: { "content-type": "text/event-stream" } });
  };
  const reader = (await send(path, "123", { model: "fast", stream: true })).body!.getReader();
  await reader.read();
  await reader.cancel();
  await stopped.promise;
  const totals = snapshot().allTime.vproviders.standard.fast;
  expect(totals.requests).toBe(1);
  expect(totals.missingUsage).toBe(reported ? 0 : 1);
  expect(totals.output).toBe(reported ? 12 : 0);
});

test("atomic scoped changes observed automatically; no registry means policy only", async () => {
  proxy.close();
  proxy = createProxy({ dir, key });
  expect((await send("/vproviders", "789")).status).toBe(200);
  const changed = Promise.withResolvers<void>();
  const watcher = watch(dir, (_, name) => {
    if (name === "789.config.yml") changed.resolve();
  });
  try {
    publish("789.config.yml", "vproviders: { standard: { enabled: false } }");
    await changed.promise;
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(await (await send("/vproviders", "789")).json()).toEqual({ providers: {} });
  } finally {
    watcher.close();
  }
});

test("unresolved credentials and duplicate aliases deny dispatch", async () => {
  const original = readFileSync(join(dir, "global.config.yml"), "utf8");
  for (const text of [original.replace("test-only", "${MISSING_TEST_SECRET_19443}"),
    original + original.slice(original.indexOf("      - id: fast"))]) {
    publish("global.config.yml", text);
    proxy.reload();
    expect((await send(path, "123", { model: "fast" })).status).toBe(503);
  }
  expect(calls).toHaveLength(0);
});

test("real server rejects oversized requests and flushes concurrent generations on close", async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: proxy.fetch, maxRequestBodySize: 32 * 1024 * 1024 });
  try {
    const post = (body: string) => fetch(`http://127.0.0.1:${server.port}${path}`, {
      method: "POST", headers: { authorization: `Bearer ${issueToken(key, "123")}` }, body,
    });
    expect((await post("x".repeat(32 * 1024 * 1024 + 1))).status).toBe(413);
    await Promise.all(Array.from({ length: 5 }, async () => {
      const result = await post('{"model":"fast"}');
      expect(await result.json()).toEqual({ model: "example/fast", usage });
    }));
    proxy.close();
    const saved = Bun.YAML.parse(readFileSync(join(dir, "123.usage.yml"), "utf8")) as any;
    expect(saved.daily.vproviders.standard.fast.requests).toBe(5);
  } finally {
    await server.stop(true);
  }
});

test("configured credentials, distinct routes and scoped opt-in; timed flush preserves public aliases", async () => {
  const original = readFileSync(join(dir, "global.config.yml"), "utf8");
  process.env.PROXY_TEST_ONLY = "secret-placeholder";
  const written = Promise.withResolvers<void>();
  const watcher = watch(dir, (_, file) => {
    if (file === "123.usage.yml") written.resolve();
  });
  try {
    publish("global.config.yml", original.replace("enabled: true", "enabled: false").replace("vproviders:", `
  other:
    baseURL: http://127.0.0.1:${upstream.port}/other/
    headers: { Authorization: "Bearer \${PROXY_TEST_ONLY}" }
vproviders:`) + `
      - id: smart
        name: Smart
        route: { upstream: other, model: example/smart }
`);
    publish("123.config.yml", "vproviders: { standard: { enabled: true } }");
    proxy.reload();
    expect((await send(path, "456", { model: "smart" })).status).toBe(404);
    expect((await send(path, "123", { model: "smart" })).status).toBe(200);
    expect(calls[0].headers.get("authorization")).toBe("Bearer secret-placeholder");
    expect(new URL(calls[0].url).pathname).toBe("/other/chat/completions");
    await written.promise;
    const saved = Bun.YAML.parse(readFileSync(join(dir, "123.usage.yml"), "utf8")) as any;
    expect(saved.daily.vproviders.standard.smart.requests).toBe(1);
  } finally {
    watcher.close();
    delete process.env.PROXY_TEST_ONLY;
  }
});
