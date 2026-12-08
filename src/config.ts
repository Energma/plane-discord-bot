import { z } from 'zod';

/** A Discord id (snowflake): 17–20 digits. */
const snowflake = z.string().regex(/^\d{17,20}$/, 'must be a Discord id (17–20 digits)');

export interface WorkspaceConfig {
  /** Plane workspace slug, as it appears in Plane URLs (`/supa-low/...`). */
  slug: string;
  /** Secret Plane shows when the webhook is created; signs every delivery. */
  secret: string;
  /** Channel for this workspace's notifications (falls back to DISCORD_CHANNEL_ID). */
  channelId: string;
  /** Optional Plane API key, used only to turn ids into names (reporter, old status, project key). */
  apiKey?: string;
}

export interface Config {
  discordToken: string;
  port: number;
  /** Public Plane URL that links in Discord point at. */
  planeBaseUrl: string;
  /** Where the bot calls the Plane API from inside the network (defaults to planeBaseUrl). */
  planeApiUrl: string;
  workspaces: Map<string, WorkspaceConfig>;
}

/**
 * Env var suffix for a workspace slug: `supa-low` -> `SUPA_LOW`. Per-workspace settings use
 * suffixed names so any number of workspaces fit in one flat env file.
 */
export function envSuffix(slug: string): string {
  return slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

const baseSchema = z.object({
  DISCORD_TOKEN: z
    .string()
    .min(50, 'DISCORD_TOKEN looks too short; copy the bot token from the Developer Portal'),
  DISCORD_CHANNEL_ID: snowflake,
  PLANE_BASE_URL: z.url(),
  PLANE_API_URL: z.url().optional(),
  PLANE_WORKSPACES: z
    .string()
    .transform((s) =>
      s
        .split(',')
        .map((w) => w.trim())
        .filter(Boolean),
    )
    .pipe(
      z.array(z.string().regex(/^[a-z0-9-]+$/, 'workspace slugs are lowercase letters, digits and -')).min(1),
    ),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = baseSchema.safeParse(env);
  if (!parsed.success) throw new Error(`invalid configuration:\n${z.prettifyError(parsed.error)}`);
  const base = parsed.data;

  const problems: string[] = [];
  const workspaces = new Map<string, WorkspaceConfig>();
  for (const slug of base.PLANE_WORKSPACES) {
    const suffix = envSuffix(slug);
    const secret = env[`PLANE_WEBHOOK_SECRET_${suffix}`]?.trim();
    // An unsigned workspace would accept forged events from anyone who can reach the port.
    if (!secret || secret.startsWith('change-me')) {
      problems.push(`PLANE_WEBHOOK_SECRET_${suffix} is required for workspace "${slug}"`);
      continue;
    }
    const channelId = env[`DISCORD_CHANNEL_ID_${suffix}`]?.trim() || base.DISCORD_CHANNEL_ID;
    if (!snowflake.safeParse(channelId).success) {
      problems.push(`DISCORD_CHANNEL_ID_${suffix} must be a Discord id`);
      continue;
    }
    const apiKey = env[`PLANE_API_KEY_${suffix}`]?.trim() || undefined;
    workspaces.set(slug, { slug, secret, channelId, apiKey });
  }
  if (problems.length) throw new Error(`invalid configuration:\n  ✖ ${problems.join('\n  ✖ ')}`);

  return {
    discordToken: base.DISCORD_TOKEN,
    port: base.PORT,
    planeBaseUrl: stripSlash(base.PLANE_BASE_URL),
    planeApiUrl: stripSlash(base.PLANE_API_URL ?? base.PLANE_BASE_URL),
    workspaces,
  };
}

function stripSlash(url: string): string {
  return url.replace(/\/+$/, '');
}
