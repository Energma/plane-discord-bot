import { describe, expect, it } from 'vitest';
import { formatDelivery, type Embed } from '../src/notify/format.ts';
import { noLookup } from '../src/plane/lookup.ts';
import { energmaSite, fakeLookup, fixture, supaLow } from './helpers.ts';

const now = () => new Date('2026-12-08T17:00:00Z');
const base = 'https://plane.example.com';
const ctx = { ws: supaLow, lookup: fakeLookup, planeBaseUrl: base, now };

const field = (e: Embed, name: string) => e.fields.find((f) => f.name === name)?.value;

/** Characters Discord counts toward its 6000 per-message embed limit. */
function embedSize(e: Embed): number {
  return (
    e.title.length +
    (e.description?.length ?? 0) +
    (e.author?.name.length ?? 0) +
    e.footer.text.length +
    e.fields.reduce((n, f) => n + f.name.length + f.value.length, 0)
  );
}

describe('new work item', () => {
  it('shows who, key, title, link, status, priority, type, assignee and reporter', async () => {
    const e = (await formatDelivery(fixture('issue-created'), ctx))!;
    expect(e.author?.name).toBe('marko created a work item');
    expect(e.title).toBe('SUPA-42 · Login page returns 500 on expired session');
    expect(e.url).toBe(`${base}/supa-low/browse/SUPA-42/`);
    expect(field(e, 'Status')).toBe('Todo');
    expect(field(e, 'Priority')).toBe('High');
    expect(field(e, 'Type')).toBe('Work item');
    expect(field(e, 'Assignee')).toBe('ana');
    expect(field(e, 'Reporter')).toBe('marko');
    expect(e.footer.text).toBe('Plane · supa-low');
    expect(e.timestamp).toBe('2026-12-08T17:00:00.000Z');
  });

  it('without a Plane API key falls back to a project-scoped link and the actor as reporter', async () => {
    const e = (await formatDelivery(fixture('issue-created'), { ...ctx, lookup: noLookup }))!;
    expect(e.title).toBe('Login page returns 500 on expired session');
    expect(e.url).toBe(
      `${base}/supa-low/projects/6b5a4c3d-0000-4000-8000-0000000000d1/issues/a1f4e7c2-3b5d-4e6f-8a9b-0c1d2e3f4a5b/`,
    );
    expect(field(e, 'Reporter')).toBe('marko');
  });
});

describe('status change', () => {
  it('shows old → new status', async () => {
    const e = (await formatDelivery(fixture('issue-state-updated'), ctx))!;
    expect(e.author?.name).toBe('ana changed the status');
    expect(e.description).toBe('**Todo** → **In Progress**');
    expect(field(e, 'Status')).toBe('In Progress');
  });

  it('shows only the new status when the old one cannot be looked up', async () => {
    const e = (await formatDelivery(fixture('issue-state-updated'), { ...ctx, lookup: noLookup }))!;
    expect(e.description).toBe('→ **In Progress**');
  });
});

describe('assignee change', () => {
  it('lists who was added and who was removed', async () => {
    const e = (await formatDelivery(fixture('issue-assignees-updated'), ctx))!;
    expect(e.author?.name).toBe('marko changed the assignees');
    expect(e.description).toBe('➕ ivan\n➖ ana');
    expect(field(e, 'Assignee')).toBe('ivan');
    expect(field(e, 'Priority')).toBe('Urgent');
  });

  it('names removed people generically without a lookup', async () => {
    const e = (await formatDelivery(fixture('issue-assignees-updated'), { ...ctx, lookup: noLookup }))!;
    expect(e.description).toBe('➕ ivan\n➖ a member');
  });

  it('accepts assignee ids sent as a JSON string', async () => {
    const d = fixture('issue-assignees-updated');
    d.activity!.old_value = JSON.stringify(d.activity!.old_value);
    const e = (await formatDelivery(d, ctx))!;
    expect(e.description).toBe('➕ ivan\n➖ ana');
  });
});

describe('comment', () => {
  it('shows commenter, work item and the comment with mentions neutralised', async () => {
    const e = (await formatDelivery(fixture('issue-comment-created'), {
      ...ctx,
      ws: energmaSite,
      lookup: noLookup,
    }))!;
    expect(e.author?.name).toBe('ana commented');
    expect(e.title).toBe('SITE-7 · Hero image is blurry on retina screens');
    expect(e.url).toBe(`${base}/energma-site/browse/SITE-7/`);
    expect(e.description).toContain('@​everyone');
    expect(e.description).not.toMatch(/@everyone|<@\d/);
    expect(field(e, 'Priority')).toBe('Medium');
  });

  it('truncates a very long comment', async () => {
    const d = fixture('issue-comment-created');
    (d.data as { comment_stripped: string }).comment_stripped = 'word '.repeat(5000);
    const e = (await formatDelivery(d, { ...ctx, ws: energmaSite }))!;
    expect(Array.from(e.description!).length).toBeLessThanOrEqual(1500);
    expect(e.description!.endsWith('…')).toBe(true);
  });
});

describe('safety and limits', () => {
  it('neutralises mentions in titles and names too', async () => {
    const d = fixture('issue-created');
    (d.data as { name: string }).name = '@here <@&123456789012345678> deploy';
    d.activity!.actor!.display_name = '@everyone';
    const e = (await formatDelivery(d, ctx))!;
    for (const text of [e.title, e.author!.name]) expect(text).not.toMatch(/@(everyone|here)|<@&\d/);
  });

  it('keeps even a maximal embed under every Discord limit', async () => {
    const d = fixture('issue-created');
    const long = 'x'.repeat(10_000);
    (d.data as { name: string }).name = long;
    d.activity!.actor!.display_name = long;
    (d.data as { assignees: unknown[] }).assignees = Array.from({ length: 40 }, (_, i) => ({
      id: `id-${i}`,
      display_name: long,
    }));
    const e = (await formatDelivery(d, ctx))!;
    expect(e.title.length).toBeLessThanOrEqual(256);
    expect(e.author!.name.length).toBeLessThanOrEqual(256);
    expect(e.fields.length).toBeLessThanOrEqual(25);
    for (const f of e.fields) expect(f.value.length).toBeLessThanOrEqual(1024);
    expect(embedSize(e)).toBeLessThanOrEqual(6000);
  });
});

describe('ignored events', () => {
  it('ignores other field updates, deletes and unknown events', async () => {
    expect(await formatDelivery(fixture('issue-description-updated'), ctx)).toBeNull();
    expect(await formatDelivery({ ...fixture('issue-created'), action: 'deleted' }, ctx)).toBeNull();
    expect(await formatDelivery({ ...fixture('issue-created'), event: 'cycle' }, ctx)).toBeNull();
    expect(await formatDelivery({ ...fixture('issue-comment-created'), action: 'updated' }, ctx)).toBeNull();
  });

  it('ignores a payload whose data does not look like a work item', async () => {
    expect(await formatDelivery({ ...fixture('issue-created'), data: { id: 'x' } }, ctx)).toBeNull();
  });
});
