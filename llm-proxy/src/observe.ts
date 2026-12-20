import { count, type Report } from "./usage";

export function readReport(text: string): Report | undefined {
  let usage;
  try {
    usage = JSON.parse(text)?.usage;
  } catch {
    return;
  }
  if (!count(usage?.prompt_tokens) || !count(usage?.completion_tokens)) return;
  const prompt = usage.prompt_tokens_details;
  const completion = usage.completion_tokens_details;
  return {
    input: usage.prompt_tokens,
    output: usage.completion_tokens,
    cacheRead: count(prompt?.cached_tokens) ? prompt.cached_tokens : 0,
    cacheWrite: count(prompt?.cache_write_tokens) ? prompt.cache_write_tokens : 0,
    reasoning: count(completion?.reasoning_tokens) ? completion.reasoning_tokens : 0,
  };
}

const maxEvent = 1024 * 1024;

export class StreamUsage {
  report?: Report;
  private buffer = Buffer.allocUnsafe(4096);
  private size = 0;
  private lineEmpty = true;
  private afterCR = false;

  push(bytes: Uint8Array) {
    for (const byte of bytes) {
      const skipLF = this.afterCR && byte === 10;
      this.afterCR = byte === 13;
      if (skipLF && !this.size) continue;
      const newline = byte === 10 || byte === 13;
      if (!skipLF && newline && this.lineEmpty) {
        if (this.size && this.size <= maxEvent) this.observe();
        this.size = 0;
        continue;
      }
      this.lineEmpty = newline;
      if (this.size >= maxEvent) {
        this.size = maxEvent + 1;
        continue;
      }
      if (this.size === this.buffer.length) {
        const next = Buffer.allocUnsafe(this.size * 2);
        this.buffer.copy(next);
        this.buffer = next;
      }
      this.buffer[this.size++] = byte;
    }
  }

  private observe() {
    const text = this.buffer.toString("utf8", 0, this.size);
    const data = text.split(/\r\n?|\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5)).join("\n");
    if (data && data.trim() !== "[DONE]") this.report = readReport(data) ?? this.report;
  }
}
