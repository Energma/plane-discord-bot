import type { Config, WorkspaceConfig } from './config.ts';
import { ChannelQueue, type PostEmbed } from './discord/queue.ts';
import { createHttpServer } from './http/server.ts';
import { formatDelivery } from './notify/format.ts';
import type { PlaneLookup } from './plane/lookup.ts';
import type { PlaneDelivery } from './plane/types.ts';

/**
 * Wires the pieces without touching the network, so tests can run the real HTTP server and
 * formatter against a fake Discord `post` and fake Plane lookups.
 */
export function createApp(deps: {
  config: Pick<Config, 'workspaces' | 'planeBaseUrl'>;
  lookup: PlaneLookup;
  post: PostEmbed;
  isReady: () => boolean;
  queueOptions?: ConstructorParameters<typeof ChannelQueue>[1];
}) {
  const queue = new ChannelQueue(deps.post, deps.queueOptions);

  async function onDelivery(ws: WorkspaceConfig, delivery: PlaneDelivery): Promise<void> {
    const embed = await formatDelivery(delivery, {
      ws,
      lookup: deps.lookup,
      planeBaseUrl: deps.config.planeBaseUrl,
    });
    if (embed) queue.enqueue(ws.channelId, embed);
  }

  const server = createHttpServer({
    workspaces: deps.config.workspaces,
    onDelivery,
    isReady: deps.isReady,
    pending: () => queue.pending(),
  });

  return { server, queue, onDelivery };
}
