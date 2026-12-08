/**
 * Send a signed sample Plane delivery to a running bot, to test the whole path without Plane:
 *
 *   make send-sample WS=supa-low EVENT=issue-created [URL=http://127.0.0.1:8080]
 *
 * It signs with the workspace secret from .env, exactly like Plane. The bot then posts to the
 * configured Discord channel, so point DISCORD_CHANNEL_ID at a test channel first.
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { envSuffix } from '../src/config.ts';

const [ws = 'supa-low', event = 'issue-created', url = 'http://127.0.0.1:8080'] = process.argv.slice(2);
const secret = process.env[`PLANE_WEBHOOK_SECRET_${envSuffix(ws)}`];
if (!secret) {
  console.error(`PLANE_WEBHOOK_SECRET_${envSuffix(ws)} is not set in .env`);
  process.exit(1);
}

const payload = JSON.parse(readFileSync(new URL(`../test/fixtures/${event}.json`, import.meta.url), 'utf8'));
payload.workspace_slug = ws;
const body = JSON.stringify(payload);

const res = await fetch(`${url}/webhooks/${ws}`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-plane-event': payload.event,
    'x-plane-delivery': `sample-${Date.now()}`,
    'x-plane-signature': createHmac('sha256', secret).update(body).digest('hex'),
  },
  body,
});
console.log(res.status, await res.text());
process.exit(res.ok ? 0 : 1);
