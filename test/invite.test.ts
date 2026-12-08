import { describe, expect, it } from 'vitest';
import { inviteUrl } from '../src/discord/client.ts';

describe('inviteUrl', () => {
  it('asks only for View Channel, Send Messages and Embed Links, with room for slash commands', () => {
    const u = new URL(inviteUrl('123456789012345678'));
    expect(u.origin + u.pathname).toBe('https://discord.com/oauth2/authorize');
    expect(u.searchParams.get('client_id')).toBe('123456789012345678');
    expect(u.searchParams.get('permissions')).toBe('19456');
    expect(u.searchParams.get('scope')).toBe('bot applications.commands');
  });
});
