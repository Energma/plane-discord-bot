import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { WorkspaceConfig } from '../src/config.ts';
import type { PlaneLookup } from '../src/plane/lookup.ts';
import type { PlaneDelivery } from '../src/plane/types.ts';

export function fixture(name: string): PlaneDelivery {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
}

export function sign(body: string | Buffer, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

export const supaLow: WorkspaceConfig = {
  slug: 'supa-low',
  secret: 'test-secret-supa-low',
  channelId: '111111111111111111',
  apiKey: 'plane_api_test',
};

export const energmaSite: WorkspaceConfig = {
  slug: 'energma-site',
  secret: 'test-secret-energma-site',
  channelId: '222222222222222222',
};

/** Lookup that knows the ids used in the fixtures, like a Plane API with a key would. */
export const fakeLookup: PlaneLookup = {
  project: async (_ws, id) =>
    id === '6b5a4c3d-0000-4000-8000-0000000000d1' ? { identifier: 'SUPA', name: 'Supa' } : undefined,
  member: async (_ws, id) =>
    ({
      '1a2b3c4d-0000-4000-8000-0000000000c1': 'marko',
      '9e8d7c6b-0000-4000-8000-0000000000a1': 'ana',
    })[id],
  state: async (_ws, _project, id) =>
    ({
      '7f6e5d4c-0000-4000-8000-0000000000b1': 'Todo',
      '7f6e5d4c-0000-4000-8000-0000000000b2': 'In Progress',
    })[id],
};
