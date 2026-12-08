import { describe, expect, it, vi } from 'vitest';
import { ChannelQueue } from '../src/discord/queue.ts';
import type { Embed } from '../src/notify/format.ts';

const embed = (title: string): Embed => ({
  title,
  url: 'https://plane.example.com',
  color: 0,
  fields: [],
  footer: { text: 'Plane' },
  timestamp: '2026-12-08T00:00:00.000Z',
});
const noSleep = { sleep: async () => {} };

describe('ChannelQueue', () => {
  it('sends one message at a time per channel, in order', async () => {
    const sent: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const q = new ChannelQueue(async (_ch, e) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 2));
      sent.push(e.title);
      inFlight--;
    });
    for (const t of ['a', 'b', 'c']) q.enqueue('1', embed(t));
    await q.idle();
    expect(sent).toEqual(['a', 'b', 'c']);
    expect(maxInFlight).toBe(1);
  });

  it('retries transient failures with backoff', async () => {
    const post = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('bad gateway'), { status: 502 }))
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValue(undefined);
    const sleeps: number[] = [];
    const q = new ChannelQueue(post, { sleep: async (ms) => void sleeps.push(ms) });
    q.enqueue('1', embed('a'));
    await q.idle();
    expect(post).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([1000, 4000]);
  });

  it('does not retry permanent errors such as missing permissions, and keeps going', async () => {
    const post = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('Missing Permissions'), { status: 403, code: 50013 }))
      .mockResolvedValue(undefined);
    const q = new ChannelQueue(post, noSleep);
    q.enqueue('1', embed('a'));
    q.enqueue('1', embed('b'));
    await q.idle();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1]![1].title).toBe('b');
  });

  it('gives up after the last attempt', async () => {
    const post = vi.fn().mockRejectedValue(new Error('down'));
    const q = new ChannelQueue(post, { ...noSleep, attempts: 3 });
    q.enqueue('1', embed('a'));
    await q.idle();
    expect(post).toHaveBeenCalledTimes(3);
    expect(q.pending()).toBe(0);
  });

  it('drops the oldest messages when a channel backlog is full', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const sent: string[] = [];
    const q = new ChannelQueue(
      async (_ch, e) => {
        await gate;
        sent.push(e.title);
      },
      { maxPending: 2 },
    );
    for (const t of ['first', 'b', 'c', 'd']) q.enqueue('1', embed(t));
    release();
    await q.idle();
    // 'first' was already being sent; of b, c, d only the newest two fit.
    expect(sent).toEqual(['first', 'c', 'd']);
  });
});
