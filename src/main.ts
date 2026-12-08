import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createDiscordBot } from './discord/client.ts';
import { log } from './log.ts';
import { createPlaneLookup } from './plane/lookup.ts';

async function main(): Promise<void> {
  const config = loadConfig();
  const bot = createDiscordBot();
  const { server, queue } = createApp({
    config,
    lookup: createPlaneLookup(config.planeApiUrl),
    post: (channelId, embed) => bot.post(channelId, embed),
    isReady: () => bot.client.isReady(),
  });

  // Registered before anything slow: as PID 1 in a container, node ignores SIGTERM without a
  // handler, so a stop during a long login retry would otherwise wait for SIGKILL.
  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info('shutting down', { signal, pending: queue.pending() });
    server.close();
    // Give queued messages a moment to go out (only possible when connected), but never hang
    // a container stop: podman sends SIGKILL after 10 s.
    if (bot.client.isReady()) await Promise.race([queue.idle(), new Promise((r) => setTimeout(r, 8000))]);
    await bot.stop();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  // Listen first so Plane deliveries during the Discord login are accepted and queued.
  await new Promise<void>((resolve) => server.listen(config.port, '0.0.0.0', resolve));
  log.info('listening', { port: config.port, workspaces: [...config.workspaces.keys()] });

  await bot.start(
    config.discordToken,
    [...config.workspaces.values()].map((w) => w.channelId),
  );
}

main().catch((err) => {
  // Config errors list every problem; never print the env itself (it holds the token).
  log.error('fatal', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
