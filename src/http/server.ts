import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { WorkspaceConfig } from '../config.ts';
import { log } from '../log.ts';
import { verifyPlaneSignature } from '../plane/signature.ts';
import { deliverySchema, type PlaneDelivery } from '../plane/types.ts';

/** Plane payloads are a few KB; anything near this is not a Plane webhook. */
const MAX_BODY_BYTES = 1024 * 1024;

export interface ServerDeps {
  workspaces: Map<string, WorkspaceConfig>;
  /** Called after the delivery is verified and parsed; the HTTP response does not wait for it. */
  onDelivery(ws: WorkspaceConfig, delivery: PlaneDelivery): Promise<void>;
  /** Health: true once the Discord session is ready. */
  isReady(): boolean;
  pending(): number;
}

/**
 *   POST /webhooks/<workspace-slug>   Plane webhook target, one URL per workspace
 *   GET  /healthz                     200 when connected to Discord, else 503
 *
 * The slug in the path picks the secret, so each Plane workspace has its own secret and a
 * delivery signed for one workspace is rejected on another's URL.
 */
export function createHttpServer(deps: ServerDeps): Server {
  return createServer((req, res) => {
    handle(req, res, deps).catch((err) => {
      log.error('request failed', { error: String(err) });
      if (!res.headersSent) reply(res, 500, { error: 'internal error' });
    });
  });
}

async function handle(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const path = new URL(req.url ?? '/', 'http://bot').pathname.replace(/\/+$/, '');

  if (path === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
    const ok = deps.isReady();
    return reply(res, ok ? 200 : 503, { ok, discord: ok ? 'ready' : 'connecting', pending: deps.pending() });
  }

  const match = /^\/webhooks\/([a-z0-9-]+)$/.exec(path);
  if (!match) return reply(res, 404, { error: 'not found' });
  if (req.method !== 'POST') return reply(res, 405, { error: 'method not allowed' });

  const ws = deps.workspaces.get(match[1]!);
  if (!ws) {
    req.resume();
    return reply(res, 404, { error: 'unknown workspace' });
  }

  const body = await readBody(req);
  if (body === 'too-large') return reply(res, 413, { error: 'payload too large' });

  const signature = header(req, 'x-plane-signature');
  if (!verifyPlaneSignature(body, signature, ws.secret)) {
    log.warn('rejected delivery with bad signature', {
      workspace: ws.slug,
      delivery: header(req, 'x-plane-delivery'),
    });
    return reply(res, 401, { error: 'invalid signature' });
  }

  let json: unknown;
  try {
    json = JSON.parse(body.toString('utf8'));
  } catch {
    return reply(res, 400, { error: 'body is not JSON' });
  }
  const parsed = deliverySchema.safeParse(json);
  if (!parsed.success) return reply(res, 400, { error: 'not a Plane webhook payload' });
  if (parsed.data.workspace_slug !== ws.slug) {
    return reply(res, 400, { error: 'workspace_slug does not match the URL' });
  }

  reply(res, 202, { accepted: true });
  const delivery = parsed.data;
  log.info('delivery', {
    workspace: ws.slug,
    delivery: header(req, 'x-plane-delivery'),
    event: delivery.event,
    action: delivery.action,
    field: delivery.activity?.field ?? undefined,
  });
  deps
    .onDelivery(ws, delivery)
    .catch((err) => log.error('handling delivery failed', { workspace: ws.slug, error: String(err) }));
}

function readBody(req: IncomingMessage): Promise<Buffer | 'too-large'> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(tooLarge ? 'too-large' : Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function header(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function reply(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}
