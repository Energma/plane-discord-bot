import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import type { Embed } from '../src/notify/format.ts';
import { energmaSite, fakeLookup, fixture, sign, supaLow } from './helpers.ts';

let url: string;
let posted: Array<{ channelId: string; embed: Embed }>;
let ready: boolean;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  posted = [];
  ready = true;
  app = createApp({
    config: {
      workspaces: new Map([
        [supaLow.slug, supaLow],
        [energmaSite.slug, energmaSite],
      ]),
      planeBaseUrl: 'https://plane.example.com',
    },
    lookup: fakeLookup,
    post: async (channelId, embed) => void posted.push({ channelId, embed }),
    isReady: () => ready,
  });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

afterEach(() => new Promise<void>((r) => app.server.close(() => r())));

function deliver(slug: string, payload: unknown, secret: string, opts: { signature?: string } = {}) {
  // JS serialization here; signature.test.ts covers Plane's exact Python bytes.
  const body = JSON.stringify(payload);
  return fetch(`${url}/webhooks/${slug}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-plane-event': 'issue',
      'x-plane-delivery': 'test-delivery',
      'x-plane-signature': opts.signature ?? sign(body, secret),
    },
    body,
  });
}

async function settle() {
  // The handler replies 202 before formatting; wait for formatting and the queue.
  await new Promise((r) => setTimeout(r, 20));
  await app.queue.idle();
}

describe('POST /webhooks/<workspace>', () => {
  it('accepts a signed delivery and posts it to the workspace channel', async () => {
    const res = await deliver('supa-low', fixture('issue-created'), supaLow.secret);
    expect(res.status).toBe(202);
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0]!.channelId).toBe(supaLow.channelId);
    expect(posted[0]!.embed.title).toBe('SUPA-42 · Login page returns 500 on expired session');
  });

  it('routes each workspace to its own secret and channel', async () => {
    const res = await deliver('energma-site', fixture('issue-comment-created'), energmaSite.secret);
    expect(res.status).toBe(202);
    await settle();
    expect(posted[0]!.channelId).toBe(energmaSite.channelId);
  });

  it('rejects a delivery signed with another workspace secret', async () => {
    const payload = { ...fixture('issue-created'), workspace_slug: 'energma-site' };
    const res = await deliver('energma-site', payload, supaLow.secret);
    expect(res.status).toBe(401);
    await settle();
    expect(posted).toHaveLength(0);
  });

  it('rejects an unsigned delivery', async () => {
    const res = await deliver('supa-low', fixture('issue-created'), supaLow.secret, { signature: '' });
    expect(res.status).toBe(401);
  });

  it('rejects a correctly signed delivery for another workspace posted to this URL', async () => {
    const payload = { ...fixture('issue-created'), workspace_slug: 'energma-site' };
    const res = await deliver('supa-low', payload, supaLow.secret);
    expect(res.status).toBe(400);
  });

  it('answers 404 for an unknown workspace and an unknown path', async () => {
    expect((await deliver('someone-else', fixture('issue-created'), 'x')).status).toBe(404);
    expect((await fetch(`${url}/nope`)).status).toBe(404);
  });

  it('rejects oversized bodies', async () => {
    const big = 'x'.repeat(1024 * 1024 + 10);
    const res = await fetch(`${url}/webhooks/supa-low`, { method: 'POST', body: big });
    expect(res.status).toBe(413);
  });

  it('rejects signed bodies that are not Plane payloads', async () => {
    const body = '{"hello": "world"}';
    const res = await fetch(`${url}/webhooks/supa-low`, {
      method: 'POST',
      headers: { 'x-plane-signature': sign(body, supaLow.secret) },
      body,
    });
    expect(res.status).toBe(400);
  });

  it('accepts but does not post events it ignores', async () => {
    const res = await deliver('supa-low', fixture('issue-description-updated'), supaLow.secret);
    expect(res.status).toBe(202);
    await settle();
    expect(posted).toHaveLength(0);
  });

  it('only allows POST on the webhook path', async () => {
    expect((await fetch(`${url}/webhooks/supa-low`)).status).toBe(405);
  });
});

describe('GET /healthz', () => {
  it('is 200 when connected to Discord and 503 while connecting', async () => {
    expect((await fetch(`${url}/healthz`)).status).toBe(200);
    ready = false;
    const res = await fetch(`${url}/healthz`);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, discord: 'connecting' });
  });
});
