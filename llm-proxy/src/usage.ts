import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Report = { input: number; output: number; cacheRead: number; cacheWrite: number; reasoning: number };
type Counters = Report & { requests: number; missingUsage: number };
type UpstreamError = { status: number; body: string; truncated?: true };
type Label = { timestamp: number; vprovider: string; model: string };
type Attempt = Label & { uid: string; report?: Report; error?: UpstreamError };
type Bucket = { start?: number; vproviders: Record<string, Record<string, Counters>> };
const lifetimes = { hourly: 3600, daily: 86400, weekly: 604800, monthly: 2592000, allTime: Infinity };
type Period = keyof typeof lifetimes;
const periods = Object.keys(lifetimes) as Period[];
type Snapshot = Partial<Record<Period, Bucket>> & { errors: (Label & UpstreamError)[] };
const empty = { requests: 0, missingUsage: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };

function mapping(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function valid(data: unknown): data is Snapshot {
  if (!mapping(data) || !Array.isArray(data.errors)) return false;
  for (const e of data.errors) {
    if (!mapping(e) || !count(e.timestamp) || typeof e.vprovider !== "string" || typeof e.model !== "string" ||
        !count(e.status) || e.status < 400 || e.status > 599 || typeof e.body !== "string" ||
        (e.truncated !== undefined && e.truncated !== true)) return false;
  }
  for (const period of periods) {
    const bucket = data[period];
    if (!mapping(bucket) || !mapping(bucket.vproviders)) return false;
    if (period === "allTime" ? bucket.start !== undefined : !count(bucket.start)) return false;
    for (const models of Object.values(bucket.vproviders)) {
      if (!mapping(models)) return false;
      for (const counters of Object.values(models)) {
        if (!mapping(counters) || !Object.keys(empty).every(field => count(counters[field]))) return false;
      }
    }
  }
  return true;
}

function read(path: string): Snapshot {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { errors: [] };
    throw err;
  }
  // Snapshots use compact JSON, a YAML subset, so error byte accounting is exact.
  const data = text.startsWith("{") ? JSON.parse(text) : Bun.YAML.parse(text);
  if (!valid(data)) throw new Error("Invalid usage snapshot");
  return data;
}

function apply(data: Snapshot, { timestamp, vprovider, model, report, error }: Attempt) {
  for (const period of periods) {
    let bucket = data[period];
    if (!bucket || (bucket.start !== undefined && timestamp >= bucket.start + lifetimes[period])) {
      bucket = { vproviders: Object.create(null) };
      if (period !== "allTime") bucket.start = timestamp;
      data[period] = bucket;
    }
    const providers = bucket.vproviders;
    if (!Object.hasOwn(providers, vprovider)) Object.defineProperty(providers, vprovider, { value: Object.create(null), enumerable: true });
    const models = providers[vprovider];
    if (!Object.hasOwn(models, model)) Object.defineProperty(models, model, { value: { ...empty }, enumerable: true });
    const totals = models[model];
    totals.requests++;
    if (!report) totals.missingUsage++;
    else for (const field of Object.keys(report) as (keyof Report)[]) totals[field] += report[field];
  }
  if (error) data.errors.push({ timestamp, vprovider, model, ...error });
}

function prune(data: Snapshot, now: number) {
  let bytes = 2; // brackets
  let first = data.errors.length;
  while (first > 0) {
    const entry = data.errors[first - 1];
    if (entry.timestamp < now - 86400) break;
    bytes += Buffer.byteLength(JSON.stringify(entry)) + Number(first < data.errors.length);
    if (bytes > 10_000_000) break;
    first--;
  }
  data.errors = data.errors.slice(first);
}

export class Usage {
  private pending = new Map<string, Attempt[]>();

  constructor(private dir: string) {}

  record(attempt: Attempt) {
    const batch = this.pending.get(attempt.uid) ?? [];
    batch.push(attempt);
    this.pending.set(attempt.uid, batch);
  }

  flush(now = Math.floor(Date.now() / 1000)) {
    for (const [uid, batch] of this.pending) {
      const path = join(this.dir, `${uid}.usage.yml`);
      const temp = `${path}.${crypto.randomUUID()}.tmp`;
      try {
        const data = read(path);
        for (const attempt of batch) apply(data, attempt);
        prune(data, now);
        writeFileSync(temp, JSON.stringify(data) + "\n", { mode: 0o600, flag: "wx" });
        renameSync(temp, path);
        this.pending.delete(uid);
      } catch {
        console.error(`Could not update ${path}; retaining pending usage`);
        try { rmSync(temp, { force: true }); } catch { /* Directory unavailable. */ }
      }
    }
  }
}
