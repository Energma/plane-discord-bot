import { describe, expect, it, vi } from 'vitest';
import { createPlaneLookup } from '../src/plane/lookup.ts';
import { energmaSite, supaLow } from './helpers.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('createPlaneLookup', () => {
  it('resolves project, member and state through the Plane API with the workspace key', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const u = String(input);
      if (u.endsWith('/projects/p1/')) return json({ id: 'p1', identifier: 'SUPA', name: 'Supa' });
      if (u.endsWith('/members/')) return json([{ id: 'u1', display_name: 'ana' }]);
      if (u.includes('/projects/p1/states/')) return json({ results: [{ id: 's1', name: 'Done' }] });
      return json({}, 404);
    });
    const lookup = createPlaneLookup('http://api:8000', fetchMock as typeof fetch);
    expect(await lookup.project(supaLow, 'p1')).toEqual({ identifier: 'SUPA', name: 'Supa' });
    expect(await lookup.member(supaLow, 'u1')).toBe('ana');
    expect(await lookup.state(supaLow, 'p1', 's1')).toBe('Done');

    const [firstUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(firstUrl).toBe('http://api:8000/api/v1/workspaces/supa-low/projects/p1/');
    expect((init.headers as Record<string, string>)['X-Api-Key']).toBe('plane_api_test');
  });

  it('caches list lookups', async () => {
    const fetchMock = vi.fn(async () => json([{ id: 'u1', display_name: 'ana' }]));
    const lookup = createPlaneLookup('http://api:8000', fetchMock as typeof fetch);
    await lookup.member(supaLow, 'u1');
    await lookup.member(supaLow, 'u2');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not call Plane for a workspace without an API key', async () => {
    const fetchMock = vi.fn();
    const lookup = createPlaneLookup('http://api:8000', fetchMock as typeof fetch);
    expect(await lookup.member(energmaSite, 'u1')).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns undefined when Plane errors, and retries on the next call', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ detail: 'forbidden' }, 403))
      .mockResolvedValueOnce(json([{ id: 'u1', display_name: 'ana' }]));
    const lookup = createPlaneLookup('http://api:8000', fetchMock as typeof fetch);
    expect(await lookup.member(supaLow, 'u1')).toBeUndefined();
    expect(await lookup.member(supaLow, 'u1')).toBe('ana');
  });
});
