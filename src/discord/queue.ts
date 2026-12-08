import { log } from '../log.ts';
import type { Embed } from '../notify/format.ts';

export type PostEmbed = (channelId: string, embed: Embed) => Promise<void>;

export interface QueueOptions {
  /** Most pending messages per channel; beyond it the oldest are dropped (with a log line). */
  maxPending?: number;
  /** Attempts per message for transient failures (network errors, 5xx after discord.js gave up). */
  attempts?: number;
  /** Backoff before attempt n (1-based) in ms. */
  backoffMs?: (attempt: number) => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Serial, bounded send queue per channel.
 *
 * Why: Plane can fire many deliveries in a burst (one per changed field). discord.js already
 * waits out 429s and shares per-route rate-limit buckets, but sending one message at a time per
 * channel keeps them in the order Plane produced them and keeps a Discord outage from turning
 * into unbounded memory. HTTP handlers only enqueue, so Plane gets its 2xx immediately and never
 * times out (or, after repeated failures, disables the webhook) because Discord is slow.
 */
export class ChannelQueue {
  private readonly queues = new Map<string, Embed[]>();
  private readonly running = new Set<string>();
  private readonly idleWaiters: Array<() => void> = [];
  private readonly maxPending: number;
  private readonly attempts: number;
  private readonly backoffMs: (attempt: number) => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly post: PostEmbed,
    opts: QueueOptions = {},
  ) {
    this.maxPending = opts.maxPending ?? 200;
    this.attempts = opts.attempts ?? 3;
    this.backoffMs = opts.backoffMs ?? ((n) => 1000 * 4 ** (n - 1));
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  enqueue(channelId: string, embed: Embed): void {
    const q = this.queues.get(channelId) ?? [];
    q.push(embed);
    if (q.length > this.maxPending) {
      const dropped = q.splice(0, q.length - this.maxPending);
      log.warn('discord queue full, dropped oldest messages', { channelId, dropped: dropped.length });
    }
    this.queues.set(channelId, q);
    if (!this.running.has(channelId)) void this.drain(channelId);
  }

  pending(): number {
    let n = 0;
    for (const q of this.queues.values()) n += q.length;
    return n + this.running.size;
  }

  /** Resolves once every queue is empty (tests and graceful shutdown). */
  idle(): Promise<void> {
    if (this.running.size === 0) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  private async drain(channelId: string): Promise<void> {
    this.running.add(channelId);
    try {
      const q = this.queues.get(channelId)!;
      let embed: Embed | undefined;
      while ((embed = q.shift())) await this.sendWithRetry(channelId, embed);
    } finally {
      this.running.delete(channelId);
      if (this.running.size === 0) this.idleWaiters.splice(0).forEach((r) => r());
    }
  }

  private async sendWithRetry(channelId: string, embed: Embed): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.post(channelId, embed);
        return;
      } catch (err) {
        const permanent = isPermanent(err);
        if (permanent || attempt >= this.attempts) {
          log.error('discord send failed, message dropped', {
            channelId,
            attempt,
            permanent,
            error: describe(err),
            title: embed.title,
          });
          return;
        }
        log.warn('discord send failed, retrying', { channelId, attempt, error: describe(err) });
        await this.sleep(this.backoffMs(attempt));
      }
    }
  }
}

/**
 * 4xx answers (missing access 50001, missing permissions 50013, unknown channel 10003,
 * invalid embed 50035) will fail the same way again; only 429 and 5xx are worth retrying,
 * and discord.js retries those itself before an error reaches us.
 */
function isPermanent(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 429;
}

function describe(err: unknown): string {
  const e = err as { status?: number; code?: number | string; message?: string };
  return [e?.status, e?.code, e?.message ?? String(err)].filter((x) => x !== undefined).join(' ');
}
