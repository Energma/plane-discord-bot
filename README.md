# plane-discord-bot

A Discord bot that posts Plane work item activity to a Discord channel. It runs as a real
Discord application: it shows up online in the member list, posts embeds as itself, and can
grow slash commands later.

```
Plane (worker container) ──signed webhook──▶ plane-discord-bot ──embed──▶ #plane-updates
   POST http://plane-discord-bot:8080/webhooks/<workspace-slug>
```

## What gets posted

| Plane event       | Embed                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------- |
| Work item created | **who** created a work item: key, title, link, status, priority, type, assignee, reporter |
| Status changed    | **who** changed the status: `Todo → In Progress`, plus the same fields                    |
| Assignees changed | **who** changed the assignees: `➕ added` / `➖ removed`, plus the same fields            |
| Comment posted    | **who** commented: key, title, link, the comment (truncated), priority                    |

Everything else Plane sends is accepted and ignored. That covers description edits, dates,
labels, deletes, cycles and modules. Plane sends one webhook **per changed field**, and the
description alone autosaves constantly, so posting those would flood the channel.

**Attachments are not posted.** Plane's community edition sends no webhook when a file is
attached to a work item (`plane/bgtasks/webhook_task.py` covers only project, issue, cycle,
module and issue_comment). The bot will need a change in Plane before it can report them. A
comment that contains only an image or file is still posted, as "(no text …)".

Safety:

- Every delivery must carry a valid `X-Plane-Signature`: an HMAC-SHA256 of the raw body with
  that workspace's secret. Each workspace has its own URL and its own secret.
- Nothing the bot posts can ping anyone. `allowedMentions` is empty, and `@everyone`, `@here`,
  `<@user>`, `<@&role>` and `<#channel>` in Plane text are defused before posting.
- Long titles, names and comments are truncated, so every embed stays inside Discord's limits.
- Messages go out one at a time per channel, in order. discord.js waits out 429 rate limits.
  Transient failures are retried, and a Discord outage holds at most 200 queued messages per
  channel. If Discord is unreachable at startup, the bot keeps accepting webhooks and retries
  the login.

## Set it up

### 1. Create the Discord application

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and click
   **New Application**. Name it, for example **Plane**, and give it an icon; that's how it
   appears in the channel.
2. **Bot** tab:
   - Click **Reset Token** and copy the token. This is `DISCORD_TOKEN`. Discord shows it once.
     Treat it like a password: it goes only into `.env`.
   - Under **Privileged Gateway Intents**, leave **all three off** (Presence, Server Members,
     Message Content). The bot uses only the non-privileged `Guilds` intent.
   - Optional: turn **Public Bot** off so only you can add it to servers.
3. **General Information** tab: copy the **Application ID**. You need it for the invite URL.

### 2. Invite the bot to your server

Open this URL with your Application ID filled in, pick the server, and authorize:

```
https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot%20applications.commands&permissions=19456
```

`permissions=19456` is exactly **View Channel** (1024), **Send Messages** (2048) and **Embed
Links** (16384), nothing more. `applications.commands` is included so slash commands can be
added later without inviting the bot again. The bot also logs this URL once it is running.

If the channel is private, add the bot (or a role it has) to the channel with those three
permissions.

### 3. Get the channel ID

In Discord, open **User Settings → Advanced → Developer Mode** and turn it on. Then right-click
the channel and choose **Copy Channel ID**. This is `DISCORD_CHANNEL_ID`.

### 4. Allow Plane to call the bot

Plane refuses webhooks to private or internal addresses (SSRF protection) unless the host is
allow-listed. On the Plane server, in `jira-replacement/app/apps/api/.env`, which both the `api`
container (checks the URL when you save the webhook) and the `worker` container (sends it)
read:

```
WEBHOOK_ALLOWED_HOSTS=plane-discord-bot
```

Then recreate Plane's containers so they pick up the env change. A plain stop/start keeps the
old environment.

```
cd jira-replacement && make down && make run
```

### 5. Configure and build the bot

On the same server, as the same user that runs Plane (rootless podman networks are per-user):

```
git clone git@github.com:Energma/plane-discord-bot.git && cd plane-discord-bot
cp .env.example .env        # then fill in DISCORD_TOKEN, DISCORD_CHANNEL_ID, PLANE_BASE_URL
make install                # deps, tests, image
```

### 6. Add the webhook in each Plane workspace

For each workspace (`supa-low`, `energma-site`): **Workspace settings → Webhooks → Add webhook**

- **URL:** `http://plane-discord-bot:8080/webhooks/<workspace-slug>`, for example
  `http://plane-discord-bot:8080/webhooks/supa-low`
- **Events:** **Individual events** → **Work items** and **Work item comments**
- Save, then copy the **secret** Plane shows and put it in `.env` as
  `PLANE_WEBHOOK_SECRET_<SLUG>`. The slug is upper-cased with `-` turned into `_`, for example
  `PLANE_WEBHOOK_SECRET_SUPA_LOW`.

Optional: for names instead of fallbacks, create an API token as a workspace admin (**Workspace
settings → API tokens**) and set `PLANE_API_KEY_<SLUG>` and `PLANE_API_URL=http://api:8000`.
The bot uses it to resolve the reporter, the previous status, removed assignees and the project
key (`SUPA-42`) in titles and links. Without it, the reporter of a new item is the person who
created it, a status change shows only the new status, and links use the long project URL.

### 7. Run

```
make run      # start (restarts unless you stop it)
make logs     # expect: "discord ready" … "channel ok"
```

The bot now appears online in the member list. Change a work item's status in Plane and the
embed appears in the channel. To test without Plane, point `DISCORD_CHANNEL_ID` at a test
channel and run `make send-sample WS=supa-low EVENT=issue-created`. Other events:
`issue-state-updated`, `issue-assignees-updated` and `issue-comment-created`.

To bring the bot back after a reboot, run once: `make autostart`. It enables `podman-restart`
and lingering for your user.

## How Plane reaches the bot

**A. Shared network (recommended, the default).** Plane's compose project
`jira-replacement` creates the network `jira-replacement_default`. `compose.yaml` attaches the
bot to it as an external network, so Plane's worker reaches it at `http://plane-discord-bot:8080`
by container name. The port is not published on the host, so nothing outside that network can
reach the bot. Requirements: same user as Plane (rootless networks are per-user), Plane started
first, and `WEBHOOK_ALLOWED_HOSTS=plane-discord-bot` in Plane's env. If your Plane project
has another name, set `PLANE_NETWORK` in `.env` (see `podman network ls`).

**B. A domain.** If the bot runs elsewhere, or as another user, uncomment the `ports:` block in
`compose.yaml` (`127.0.0.1:8080:8080`). Put it behind an HTTPS reverse proxy on a domain such as
`plane-bot.example.com`, and use `https://plane-bot.example.com/webhooks/<slug>` as the webhook
URL. A public address passes Plane's SSRF check without `WEBHOOK_ALLOWED_HOSTS`. The signature
still protects the endpoint, but prefer A: it keeps the bot off the internet.

## Configuration

All in `.env` (gitignored). `.env.example` documents every variable.

| Variable                      | Required  | Meaning                                                     |
| ----------------------------- | --------- | ----------------------------------------------------------- |
| `DISCORD_TOKEN`               | yes       | Bot token                                                   |
| `DISCORD_CHANNEL_ID`          | yes       | Default channel                                             |
| `PLANE_BASE_URL`              | yes       | Public Plane URL, for links                                 |
| `PLANE_WORKSPACES`            | yes       | Accepted workspace slugs, comma-separated                   |
| `PLANE_WEBHOOK_SECRET_<SLUG>` | yes, each | Webhook secret per workspace                                |
| `DISCORD_CHANNEL_ID_<SLUG>`   | no        | Separate channel for one workspace                          |
| `PLANE_API_KEY_<SLUG>`        | no        | Plane API token, for names                                  |
| `PLANE_API_URL`               | no        | API base for lookups (default `PLANE_BASE_URL`)             |
| `PORT`                        | no        | Listen port (default 8080)                                  |
| `PLANE_NETWORK`               | no        | Plane's podman network (default `jira-replacement_default`) |

The bot refuses to start if a listed workspace has no secret, or still has `change-me`.

Rotating: for the token, use **Reset Token** in the portal, update `.env`, then `make restart`.
For a webhook secret, use **Regenerate** in Plane's webhook settings, update `.env`, then
`make restart`.

## Make targets

```
make install      deps + tests + image
make run          start on Plane's network
make stop         stop and remove the container
make logs         follow logs (one JSON object per line)
make restart      stop + run (reloads .env)
make status       container state
make health       /healthz from inside the container
make send-sample  signed sample delivery (WS=… EVENT=…)
make autostart    start after reboot
make test         unit tests
make check        typecheck + formatting + tests
```

## Development

```
pnpm install
pnpm test          # vitest, sample Plane payloads in test/fixtures
pnpm check
```

`test/fixtures/signed-by-python.json` was signed with Python's `json.dumps` and `hmac`, exactly
like Plane's `webhook_task.py`. It proves the bot verifies Plane's raw bytes; a re-serialized
object would not match.

Layout:

```
src/main.ts               startup and shutdown
src/app.ts                wiring (testable without network)
src/config.ts             env parsing and validation
src/http/server.ts        POST /webhooks/<slug>, GET /healthz
src/plane/                payload types, signature check, optional API lookups
src/notify/               Plane event → embed, mention escaping, truncation
src/discord/client.ts     discord.js client: intents, presence, login retry, permission check
src/discord/queue.ts      per-channel ordered, bounded, retrying send queue
src/discord/commands.ts   slash command registry (empty for now)
```

### Adding a slash command later

1. Add `src/discord/commands/<name>.ts` exporting `{ data: new SlashCommandBuilder()…, execute }`.
2. Register it in `commands` in `src/discord/commands.ts`. The client already routes
   `InteractionCreate` to it.
3. Publish it once to your server with discord.js `REST` and `Routes.applicationGuildCommands`
   (for example a `make register-commands` target).

No new permissions, intents or re-invite are needed.
