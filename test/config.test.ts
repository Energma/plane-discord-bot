import { describe, expect, it } from 'vitest';
import { envSuffix, loadConfig } from '../src/config.ts';

const token = 'x'.repeat(72);
const base = {
  DISCORD_TOKEN: token,
  DISCORD_CHANNEL_ID: '123456789012345678',
  PLANE_BASE_URL: 'https://plane.example.com/',
  PLANE_WORKSPACES: 'supa-low, energma-site',
  PLANE_WEBHOOK_SECRET_SUPA_LOW: 'secret-a',
  PLANE_WEBHOOK_SECRET_ENERGMA_SITE: 'secret-b',
};

describe('loadConfig', () => {
  it('loads several workspaces, each with its own secret', () => {
    const c = loadConfig({
      ...base,
      DISCORD_CHANNEL_ID_ENERGMA_SITE: '876543210987654321',
      PLANE_API_KEY_SUPA_LOW: 'k',
    });
    expect([...c.workspaces.keys()]).toEqual(['supa-low', 'energma-site']);
    expect(c.workspaces.get('supa-low')).toMatchObject({
      secret: 'secret-a',
      channelId: '123456789012345678',
      apiKey: 'k',
    });
    expect(c.workspaces.get('energma-site')).toMatchObject({
      secret: 'secret-b',
      channelId: '876543210987654321',
    });
    expect(c.workspaces.get('energma-site')?.apiKey).toBeUndefined();
    expect(c.planeBaseUrl).toBe('https://plane.example.com');
    expect(c.planeApiUrl).toBe('https://plane.example.com');
    expect(c.port).toBe(8080);
  });

  it('refuses to start when a workspace has no secret, or still has the example one', () => {
    expect(() => loadConfig({ ...base, PLANE_WEBHOOK_SECRET_ENERGMA_SITE: '' })).toThrow(
      /PLANE_WEBHOOK_SECRET_ENERGMA_SITE is required/,
    );
    expect(() => loadConfig({ ...base, PLANE_WEBHOOK_SECRET_SUPA_LOW: 'change-me' })).toThrow(
      /PLANE_WEBHOOK_SECRET_SUPA_LOW is required/,
    );
  });

  it('rejects a bad channel id and a missing token', () => {
    expect(() => loadConfig({ ...base, DISCORD_CHANNEL_ID: 'general' })).toThrow(/Discord id/);
    expect(() => loadConfig({ ...base, DISCORD_TOKEN: undefined })).toThrow(/DISCORD_TOKEN/);
  });

  it('never echoes the token in a configuration error', () => {
    try {
      loadConfig({ ...base, DISCORD_CHANNEL_ID: 'nope' });
    } catch (e) {
      expect(String(e)).not.toContain(token);
    }
  });

  it('derives env suffixes from slugs', () => {
    expect(envSuffix('supa-low')).toBe('SUPA_LOW');
    expect(envSuffix('energma-site')).toBe('ENERGMA_SITE');
  });
});
