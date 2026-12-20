import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Usage } from "../src/usage";
import { StreamUsage } from "../src/observe";

let dir: string;
let file: string;
let ledger: Usage;
const start = 1797709200;
const attempt = { uid: "123", vprovider: "standard", model: "fast", timestamp: start };
const report = { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, reasoning: 0 };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "usage-"));
  file = join(dir, "123.usage.yml");
  ledger = new Usage(dir);
});

afterEach(() => rmSync(dir, { recursive: true }));

function snapshot(now: number) {
  ledger.flush(now);
  return Bun.YAML.parse(readFileSync(file, "utf8")) as any;
}

test("concurrent settlements, restart and independent exact period boundaries", () => {
  for (let i = 0; i < 10; i++) ledger.record({ ...attempt, report });
  ledger.record({ ...attempt, timestamp: start + 3599 });
  expect(snapshot(start + 3599).hourly.vproviders.standard.fast.requests).toBe(11);
  ledger = new Usage(dir);
  for (const [period, seconds] of Object.entries({ hourly: 3600, daily: 86400, weekly: 604800, monthly: 2592000 })) {
    ledger.record({ ...attempt, timestamp: start + seconds, report });
    const bucket = snapshot(start + seconds)[period];
    expect(bucket.start).toBe(start + seconds);
    expect(bucket.vproviders.standard.fast.requests).toBe(1);
  }
  const totals = snapshot(start + 2592000).allTime.vproviders.standard.fast;
  expect(totals.requests).toBe(15);
  expect(totals.missingUsage).toBe(1);
  expect(totals.output).toBe(28);
});

test("error lifetime independent of daily window; byte cap evicts oldest only", () => {
  const body = "é".repeat(32768);
  for (let i = 0; i < 160; i++) {
    ledger.record({ ...attempt, timestamp: start + i, error: { status: 400, body } });
  }
  const { errors, daily } = snapshot(start + 160);
  expect(Buffer.byteLength(JSON.stringify(errors))).toBeLessThanOrEqual(10_000_000);
  expect(errors.length).toBe(152);
  expect(errors[0].timestamp).toBe(start + 8);
  expect(daily.vproviders.standard.fast.requests).toBe(160);
  ledger.record({ ...attempt, timestamp: start + 86400 + 159 });
  expect(snapshot(start + 86400 + 159).errors).toHaveLength(1);
  ledger.record({ ...attempt, timestamp: start + 86400 + 160 });
  expect(snapshot(start + 86400 + 160).errors).toHaveLength(0);
});

test("malformed existing usage never overwritten; repair permits pending flush", () => {
  for (const text of ["[", "daily: { start: wrong }", "errors: [123]"]) {
    writeFileSync(file, text);
    ledger.record(attempt);
    ledger.flush(start);
    expect(readFileSync(file, "utf8")).toBe(text);
  }
  rmSync(file);
  expect(snapshot(start).allTime.vproviders.standard.fast.requests).toBe(3);
});

test("SSE observation tolerates split UTF-8, comments, CRLF, multiple data lines and malformed events", () => {
  const observer = new StreamUsage();
  const bytes = Buffer.from(': heartbeat\r\n\r\ndata: {"usage":{"prompt_tokens":7,"completion_tokens":8}}\n\n' +
    'data: {"text":"é",\r\ndata: "usage":{"prompt_tokens":1,"completion_tokens":2}}\r\n\r\n' +
    'data: {"usage":null}\n\ndata: invalid\n\ndata: [DONE]\n\n');
  for (const byte of bytes) observer.push(Uint8Array.of(byte));
  expect(observer.report).toEqual(report);
});

test("event byte budget includes CRLF, then resets at next event", () => {
  const observer = new StreamUsage();
  const event = 'data: {"usage":{"prompt_tokens":1,"completion_tokens":2}}';
  observer.push(Buffer.from(":\r\n".repeat(360000) + event + "\r\n\r\n"));
  expect(observer.report).toBeUndefined();
  observer.push(Buffer.from(event + "\r\n\r\n"));
  expect(observer.report).toEqual(report);
});
