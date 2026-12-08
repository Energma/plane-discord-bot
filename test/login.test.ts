import { describe, expect, it, vi } from 'vitest';
import { loginWithRetry } from '../src/discord/client.ts';

describe('loginWithRetry', () => {
  it('retries network failures with growing, capped backoff', async () => {
    const login = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('getaddrinfo ENOTFOUND discord.com'), { code: 'ENOTFOUND' }),
      )
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValue('token');
    const delays: number[] = [];
    await loginWithRetry(login, { sleep: async (ms) => void delays.push(ms), maxDelayMs: 12_000 });
    expect(login).toHaveBeenCalledTimes(4);
    expect(delays).toEqual([5_000, 10_000, 12_000]);
  });

  it('fails at once on an invalid token', async () => {
    const login = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('An invalid token was provided.'), { code: 'TokenInvalid' }),
      );
    const sleep = vi.fn();
    await expect(loginWithRetry(login, { sleep })).rejects.toThrow(/invalid token/);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('fails at once on disallowed intents', async () => {
    const login = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('Used disallowed intents'), { code: 4014 }));
    await expect(loginWithRetry(login, { sleep: vi.fn() })).rejects.toThrow(/disallowed intents/);
  });
});
