import { rmSync } from 'node:fs';
import { optional, publish, report } from './files';
import type { Settings } from './settings';

type Claim = { generation: string; id: string; phase: 'request' | 'commit'; expiresAt: number };
type Deadline = number | null;
function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function deadline(value: unknown): value is Deadline {
  return value === null || timestamp(value);
}

export class Presence {
  private readonly wakeFile: string;
  private readonly sleepFile: string;
  private readonly reports: string;
  private generation?: string;
  private idleSince?: number;
  private lastReport?: number;
  private claim?: Claim;
  next: Deadline = null;

  constructor({ path }: Settings, uid: string) {
    this.wakeFile = path(`state/${uid}/wake.json`);
    this.sleepFile = path(`runtime/${uid}/inputs/sleep.json`);
    this.reports = path(`runtime/${uid}/reports`);
    const saved = optional(this.wakeFile);
    if (saved) {
      const { nextExecutionAt } = JSON.parse(saved);
      if (!deadline(nextExecutionAt)) throw new Error('Invalid saved deadline');
      this.next = nextExecutionAt;
    }
    const pending = optional(this.sleepFile);
    if (pending) this.claim = JSON.parse(pending);
  }

  private save(next: Deadline) {
    if (next === null) rmSync(this.wakeFile, { force: true });
    else publish(this.wakeFile, JSON.stringify({ nextExecutionAt: next }));
    this.next = next;
  }

  due(now: number) {
    return this.next !== null && this.next <= now + 30;
  }

  cancel() {
    this.idleSince = undefined;
    if (this.claim?.phase === 'request') this.clear();
  }

  private clear() {
    rmSync(this.sleepFile, { force: true });
    this.claim = undefined;
  }

  stopped() {
    if (this.claim) this.clear();
    this.idleSince = undefined;
    this.generation = undefined;
    this.lastReport = undefined;
  }

  get committed() { return this.claim?.phase === 'commit'; }
  get pending() { return this.claim?.phase === 'request'; }

  observe(now: number, timeout: number, canSleep: boolean) {
    if (this.claim && this.claim.expiresAt <= now) {
      this.clear();
      this.idleSince = undefined;
    }
    if (this.committed) return;
    const p = report(`${this.reports}/presence.json`);
    if (!p || typeof p.generation !== 'string' || !p.generation || !timestamp(p.timestamp) ||
      p.timestamp > now || now - p.timestamp > 15 || !timestamp(p.clients) ||
      !Array.isArray(p.blockers) || !p.blockers.every((b: unknown) => typeof b === 'string') ||
      !deadline(p.nextExecutionAt)) return this.cancel();

    if (this.generation !== p.generation || (this.lastReport !== undefined &&
      (p.timestamp - this.lastReport > 15 || p.timestamp < this.lastReport))) this.cancel();
    this.generation = p.generation;
    this.lastReport = p.timestamp;
    if (p.blockers.includes('startup')) return this.cancel();
    if (p.nextExecutionAt !== this.next) this.save(p.nextExecutionAt);
    if (!canSleep || p.clients || p.blockers.length || this.due(now)) return this.cancel();

    this.idleSince ??= now;
    if (now - this.idleSince < timeout) {
      if (this.pending) this.cancel();
      return;
    }
    if (!this.claim) {
      const claim: Claim = { generation: p.generation, id: crypto.randomUUID(), phase: 'request', expiresAt: now + 10 };
      publish(this.sleepFile, JSON.stringify(claim));
      this.claim = claim;
      return;
    }
    const ack = report(`${this.reports}/sleep-ack.json`);
    if (!ack || ack.generation !== this.claim.generation || ack.id !== this.claim.id) return;
    if (ack.accepted !== true || !deadline(ack.nextExecutionAt)) return this.cancel();
    this.save(ack.nextExecutionAt);
    if (this.due(now)) return this.cancel();
    const commit: Claim = { ...this.claim, phase: 'commit' };
    publish(this.sleepFile, JSON.stringify(commit));
    this.claim = commit;
  }
}
