import {
  ActivityType,
  ChannelType,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  PermissionFlagsBits,
  RESTEvents,
} from 'discord.js';
import { log } from '../log.ts';
import type { Embed } from '../notify/format.ts';
import { commands } from './commands.ts';

/** Exactly what the bot needs in its channel: see it, post, and have embeds render. */
export const REQUIRED_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
] as const;

export interface DiscordBot {
  client: Client;
  post(channelId: string, embed: Embed): Promise<void>;
  /** Log in and wait until the gateway session is ready (the bot then shows as online). */
  start(token: string, channelIds: string[]): Promise<void>;
  stop(): Promise<void>;
}

export function createDiscordBot(): DiscordBot {
  const client = new Client({
    // Guilds is the only intent: it is not privileged and gives channel/permission caches.
    // The bot never reads messages, so no MessageContent / GuildMembers / GuildPresences.
    intents: [GatewayIntentBits.Guilds],
    // Nothing the bot sends may ping anyone, whatever Plane text ends up in a message.
    allowedMentions: { parse: [], repliedUser: false },
  });

  client.rest.on(RESTEvents.RateLimited, (info) => {
    // discord.js waits and retries by itself; this only makes it visible.
    log.warn('discord rate limited', {
      route: info.route,
      retryAfterMs: info.retryAfter,
      global: info.global,
      limit: info.limit,
    });
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    const command = commands.find((c) => c.data.name === interaction.commandName);
    if (!command) return;
    try {
      await command.execute(interaction);
    } catch (err) {
      log.error('slash command failed', { command: interaction.commandName, error: String(err) });
      const reply = { content: 'Something went wrong.', flags: MessageFlags.Ephemeral } as const;
      await (interaction.replied || interaction.deferred
        ? interaction.followUp(reply)
        : interaction.reply(reply));
    }
  });

  client.on(Events.Error, (err) => log.error('discord client error', { error: String(err) }));

  let markReady!: () => void;
  const readyOnce = new Promise<void>((resolve) => (markReady = resolve));
  client.once(Events.ClientReady, () => markReady());

  return {
    client,

    async post(channelId, embed) {
      // Deliveries that arrive while logging in wait here (the queue is serial and bounded)
      // instead of failing and using up their retries.
      if (!client.isReady()) await readyOnce;
      const channel = client.channels.cache.get(channelId) ?? (await client.channels.fetch(channelId));
      if (!channel?.isSendable())
        throw Object.assign(new Error('channel is not a text channel the bot can send to'), { status: 400 });
      await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    },

    async start(token, channelIds) {
      await loginWithRetry(() => client.login(token));
      await readyOnce;
      const user = client.user!;
      user.setPresence({ activities: [{ name: 'Plane', type: ActivityType.Watching }], status: 'online' });
      log.info('discord ready', {
        bot: user.tag,
        guilds: client.guilds.cache.size,
        invite: inviteUrl(client.application!.id),
      });
      for (const id of new Set(channelIds)) await checkChannel(client, id);
    },

    async stop() {
      await client.destroy();
    },
  };
}

/**
 * Log in, retrying network failures (DNS, Discord outage) with backoff from 5 s to 60 s, so a
 * blip at boot neither kills the bot nor loses deliveries: the HTTP server is already up and
 * queueing. A wrong token or disallowed intents will never succeed, so those fail at once.
 */
export async function loginWithRetry(
  login: () => Promise<unknown>,
  opts: { sleep?: (ms: number) => Promise<void>; maxDelayMs?: number } = {},
): Promise<void> {
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const maxDelay = opts.maxDelayMs ?? 60_000;
  for (let attempt = 1; ; attempt++) {
    try {
      await login();
      return;
    } catch (err) {
      if (isPermanentLoginError(err)) throw err;
      const delay = Math.min(5_000 * 2 ** (attempt - 1), maxDelay);
      log.warn('discord login failed, retrying', { attempt, retryInMs: delay, error: String(err) });
      await sleep(delay);
    }
  }
}

function isPermanentLoginError(err: unknown): boolean {
  const e = err as { code?: unknown; status?: unknown; message?: unknown };
  return (
    e?.code === 'TokenInvalid' ||
    e?.code === 4004 || // gateway: authentication failed
    e?.code === 4014 || // gateway: disallowed (privileged) intents
    e?.status === 401 ||
    /invalid token|disallowed intents/i.test(String(e?.message ?? ''))
  );
}

/**
 * OAuth2 URL that adds the bot to a server with exactly REQUIRED_PERMISSIONS
 * (View Channel 1024 + Send Messages 2048 + Embed Links 16384 = 19456). `applications.commands`
 * is included now so slash commands can be added later without inviting the bot again.
 */
export function inviteUrl(applicationId: string): string {
  const permissions = REQUIRED_PERMISSIONS.reduce((a, b) => a | b, 0n);
  const params = new URLSearchParams({
    client_id: applicationId,
    scope: 'bot applications.commands',
    permissions: permissions.toString(),
  });
  return `https://discord.com/oauth2/authorize?${params}`;
}

/** Fail loudly at startup, not on the first event, when a channel id or permission is wrong. */
async function checkChannel(client: Client, channelId: string): Promise<void> {
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel) {
    log.error('cannot see channel: wrong DISCORD_CHANNEL_ID, or the bot is not in that server', {
      channelId,
    });
    return;
  }
  if (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement) {
    log.error('channel is not a text channel', { channelId, type: ChannelType[channel.type] });
    return;
  }
  const perms = channel.permissionsFor(client.user!);
  const missing = REQUIRED_PERMISSIONS.filter((p) => !perms?.has(p));
  if (missing.length) {
    const names = Object.entries(PermissionFlagsBits)
      .filter(([, bit]) => missing.includes(bit as (typeof REQUIRED_PERMISSIONS)[number]))
      .map(([name]) => name);
    log.error('missing channel permissions', { channelId, channel: channel.name, missing: names });
    return;
  }
  log.info('channel ok', { channelId, channel: channel.name });
}
