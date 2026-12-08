import type { WorkspaceConfig } from '../config.ts';
import { log } from '../log.ts';
import { userName, type PlaneUser } from './types.ts';

/**
 * Turns ids in a webhook payload into names. Webhooks carry the reporter (`created_by`), the
 * old status (`activity.old_value`) and the project only as ids, so readable embeds need a
 * lookup. Every lookup is optional: without an API key, or when Plane is unreachable, it
 * returns undefined and the formatter falls back to what the payload itself carries.
 */
export interface PlaneLookup {
  project(ws: WorkspaceConfig, projectId: string): Promise<{ identifier: string; name?: string } | undefined>;
  member(ws: WorkspaceConfig, userId: string): Promise<string | undefined>;
  state(ws: WorkspaceConfig, projectId: string, stateId: string): Promise<string | undefined>;
}

/** Lookup used when no workspace has an API key: always falls back. */
export const noLookup: PlaneLookup = {
  project: async () => undefined,
  member: async () => undefined,
  state: async () => undefined,
};

const TTL_MS = 5 * 60_000;
const TIMEOUT_MS = 5_000;

type Fetch = typeof fetch;

/**
 * Plane REST API v1 lookups (`X-Api-Key`), cached for five minutes so a burst of events for
 * one work item costs one request per resource. Members and states are fetched as whole lists
 * because one list call answers every later id in that workspace or project.
 */
export function createPlaneLookup(apiUrl: string, fetchImpl: Fetch = fetch): PlaneLookup {
  const cache = new Map<string, { at: number; value: Promise<unknown> }>();

  function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T>;
    const value = load().catch((err: unknown) => {
      // Forget failures so the next event retries instead of serving the error for 5 minutes.
      cache.delete(key);
      log.warn('plane lookup failed', { key, error: String(err) });
      return undefined as T;
    });
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  async function get(ws: WorkspaceConfig, path: string): Promise<unknown> {
    const res = await fetchImpl(`${apiUrl}/api/v1/workspaces/${ws.slug}${path}`, {
      headers: { 'X-Api-Key': ws.apiKey ?? '', accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`GET ${path} responded ${res.status}`);
    return res.json();
  }

  return {
    async project(ws, projectId) {
      if (!ws.apiKey) return undefined;
      const p = await cached(`${ws.slug}:project:${projectId}`, () => get(ws, `/projects/${projectId}/`));
      const rec = p as { identifier?: unknown; name?: unknown } | undefined;
      return typeof rec?.identifier === 'string'
        ? { identifier: rec.identifier, name: typeof rec.name === 'string' ? rec.name : undefined }
        : undefined;
    },
    async member(ws, userId) {
      if (!ws.apiKey) return undefined;
      // Workspace members endpoint returns a plain list of users (needs an admin's API key).
      const list = await cached(`${ws.slug}:members`, () => get(ws, '/members/'));
      if (!Array.isArray(list)) return undefined;
      return userName((list as PlaneUser[]).find((u) => u?.id === userId));
    },
    async state(ws, projectId, stateId) {
      if (!ws.apiKey) return undefined;
      // States are paginated: { results: [...] }.
      const page = await cached(`${ws.slug}:states:${projectId}`, () =>
        get(ws, `/projects/${projectId}/states/?per_page=100`),
      );
      const results = (page as { results?: unknown } | undefined)?.results;
      if (!Array.isArray(results)) return undefined;
      const found = (results as Array<{ id?: unknown; name?: unknown }>).find((s) => s?.id === stateId);
      return typeof found?.name === 'string' ? found.name : undefined;
    },
  };
}
