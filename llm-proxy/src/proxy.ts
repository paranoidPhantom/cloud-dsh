import { verifyToken } from "../../shared/token.ts";
import { readReport, StreamUsage } from "./observe";
import { isMapping, Policy } from "./policy";
import { type Report, Usage } from "./usage";

export const maxRequestBodySize = 32 * 1024 * 1024;
export const idleTimeout = 120;
const maxErrorBody = 64 * 1024;
const noStore = { "cache-control": "no-store" };

function reject(status: number) {
  return new Response(null, { status, headers: noStore });
}

type Dispatch = { uid: string; vprovider: string; model: string };

async function relay(request: Request, url: string, headers: Headers, body: string, label: Dispatch, usage: Usage) {
  const abort = new AbortController();
  const signal = AbortSignal.any([request.signal, abort.signal]);
  let upstream: Response;
  try {
    upstream = await fetch(url, { method: "POST", body, headers, redirect: "manual", signal, timeout: idleTimeout * 1000 });
  } catch {
    usage.record({ ...label, timestamp: Math.floor(Date.now() / 1000) });
    return reject(502);
  }
  const { status } = upstream;
  const contentType = upstream.headers.get("content-type") ?? "application/json";
  const init = { status, headers: { ...noStore, "content-type": contentType } };
  const failure = status >= 400;
  const observer = !failure && /^text\/event-stream\b/i.test(contentType) ? new StreamUsage() : undefined;
  let report: Report | undefined;
  let settled = false;
  const errorBody = failure ? Buffer.allocUnsafe(maxErrorBody) : undefined;
  let size = 0;

  function finish() {
    if (settled) return;
    settled = true;
    signal.removeEventListener("abort", finish);
    const timestamp = Math.floor(Date.now() / 1000);
    if (errorBody) {
      const raw = errorBody.subarray(0, Math.min(size, maxErrorBody));
      const text = new TextDecoder().decode(raw, { stream: size > maxErrorBody });
      usage.record({ ...label, timestamp, report: readReport(text), error: {
        status, body: text, ...(size > maxErrorBody ? { truncated: true } : {}),
      } });
    } else {
      usage.record({ ...label, timestamp, report: observer?.report ?? report });
    }
  }

  if (!upstream.body || signal.aborted) {
    finish();
    return new Response(null, init);
  }
  signal.addEventListener("abort", finish, { once: true });
  if (!observer && !failure) {
    try {
      const bytes = await upstream.bytes();
      report = readReport(new TextDecoder().decode(bytes));
      return new Response(bytes, init);
    } catch {
      return reject(502);
    } finally {
      finish();
    }
  }

  const reader = upstream.body.getReader();
  return new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          finish();
          controller.close();
          return;
        }
        if (errorBody) {
          if (size < maxErrorBody) errorBody.set(value.subarray(0, maxErrorBody - size), size);
          size += value.length;
        } else {
          observer!.push(value);
        }
        controller.enqueue(value);
      } catch (err) {
        finish();
        controller.error(err);
      }
    },
    cancel() {
      abort.abort();
      finish();
      return reader.cancel().catch(() => {});
    },
  }), init);
}

export function createProxy({ dir, key, registry }: { dir: string; key: Uint8Array; registry?: string }) {
  const policy = new Policy(dir, registry);
  const usage = new Usage(dir);
  const timer = setInterval(() => usage.flush(), 2000);
  return {
    reload() { policy.reload(); },
    flush() { usage.flush(); },
    close() {
      clearInterval(timer);
      policy.close();
      usage.flush();
    },
    async fetch(request: Request) {
      const { pathname } = new URL(request.url);
      if (request.method === "GET" && pathname === "/healthz") return new Response("ok");
      const discovery = request.method === "GET" && pathname === "/vproviders";
      const match = request.method === "POST" && /^\/([^/]+)\/v1\/chat\/completions$/.exec(pathname);
      if (!discovery && !match) return reject(404);
      const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "");
      const uid = token && verifyToken(key, token[1]);
      if (!uid) return reject(401);
      const catalog = policy.authorize(uid);
      if (typeof catalog === "number") return reject(catalog);
      if (!match) {
        const providers = Object.fromEntries([...catalog].map(([id, provider]) => [id, provider.public]));
        return Response.json({ providers }, { headers: noStore });
      }

      const vprovider = match[1];
      if (!catalog.has(vprovider)) return reject(404);
      let body: unknown;
      try {
        const bytes = await request.bytes();
        if (bytes.length > maxRequestBodySize) return reject(413);
        body = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        return reject(400);
      }
      if (!isMapping(body) || typeof body.model !== "string" || !body.model) return reject(400);
      if (body.stream !== undefined && typeof body.stream !== "boolean") return reject(400);
      if (body.stream) {
        const options = body.stream_options ?? {};
        if (!isMapping(options)) return reject(400);
        body.stream_options = { ...options, include_usage: true };
      }
      // Reception may have spanned a reload. Select both entitlement and route again.
      const current = policy.authorize(uid);
      if (typeof current === "number") return reject(current);
      const model = body.model;
      const route = current.get(vprovider)?.routes.get(model);
      if (!route) return reject(404);
      if (request.signal.aborted) return reject(400);
      body.model = route.model;
      return relay(request, route.url, route.headers(uid), JSON.stringify(body), { uid, vprovider, model }, usage);
    },
  };
}
