# Octo-Arms Hub (Cloudflare)

Gives out one isolated Octo-Arms instance per invite code: a stranger (or you,
from another device) posts an invite code once, gets back a long `mcpUrl` to
paste into their MCP client, and from then on runs entirely inside their own
Cloudflare Container - they never see or touch anyone else's memory or arms.

This is NOT "deploy server.js to a Worker". A Worker only answers `fetch`
events; it has no filesystem and can't listen on a socket. This instead runs
real Octo-Arms, unmodified, inside a [Cloudflare
Container](https://developers.cloudflare.com/containers/), one per tenant,
each backed by its own [Durable
Object](https://developers.cloudflare.com/durable-objects/) that starts it on
first use and routes traffic to it. The Worker in `src/worker.js` is only the
front door: invite-code check, secret generation, and routing a secret to the
right tenant's Durable Object.

## Read this before you invite anyone

**Container filesystem persistence across restarts is not confirmed.** Only
this Durable Object's own storage (where the tenant's two secrets live) is
documented to survive a container restart. Whether the container's own disk -
where Octo-Arms keeps `data/memory.json` and any new `arms/*.js` a tenant
approves - survives the 15-minute idle timeout and a cold restart is not
stated in Cloudflare's docs as of this writing. **Test it yourself**: provision
a tenant, save something to its memory, let it sit idle past
`INACTIVITY_TIMEOUT_MS` in `src/worker.js`, then query that memory again. If it
came back empty, treat this hub as a disposable testing environment, not
somewhere to keep anything you'd mind losing - and open an issue or raise it
with Cloudflare support, because that's the one thing that would need fixing
before this is usable for more than a demo.

## One-time setup

You need a Cloudflare account with Containers enabled, and `git clone`d this
repo locally (Wrangler builds the Docker image from your local checkout; it
does not fetch from GitHub itself).

```bash
cd cloudflare
npm install
npx wrangler login

# Routing table: which tenant a secret belongs to.
npx wrangler kv namespace create TOKENS
# Paste the "id" it prints into wrangler.jsonc, replacing REPLACE_WITH_YOUR_KV_NAMESPACE_ID.

# Invite codes - comma separated, each usable once. Make up your own, e.g.:
#   openssl rand -hex 8
npx wrangler secret put INVITE_CODES
# (paste something like: a1b2c3d4,e5f6a7b8,... then Enter)

npx wrangler deploy
```

Wrangler prints your Worker's URL, e.g. `https://octo-arms-hub.<you>.workers.dev`
(or your own domain if you've mapped one, like `omer.pages.dev`).

## Giving someone a key

```bash
curl -X POST https://<your-worker-url>/provision \
  -H 'Content-Type: application/json' \
  -d '{"inviteCode":"a1b2c3d4"}'
```

Response:

```json
{
  "mcpUrl": "https://<your-worker-url>/mcp/<64-char secret>",
  "approveUrl": "https://<your-worker-url>/approve/<64-char secret>",
  "note": "..."
}
```

- `mcpUrl` is what they paste into their MCP client as the server URL.
- `approveUrl` is theirs alone, for approving `feature_propose`/`toolbox_update`
  etc. on their own instance (same `curl .../approve/<secret> -d '{"action":"list"}'`
  pattern as a local install - see the main README). **Never hand `approveUrl`
  to an AI or put it in a prompt** - same rule as a local deployment, just now
  it also matters per-tenant, not only for you.
- Each invite code works exactly once. Generate a fresh one per person; don't
  hand out the same code to two people expecting two instances.

## Cost and abuse controls already in place

- `max_instances: 10` in `wrangler.jsonc` hard-caps concurrent containers
  across every tenant combined, however many invite codes exist.
- Invite codes are single-use and checked server-side; without a valid,
  unused code `/provision` refuses outright (403), so nobody can self-serve a
  container.
- `instance: 'lite'` (the smallest container size) and a 15-minute inactivity
  timeout keep an idle tenant from burning compute - see
  `INACTIVITY_TIMEOUT_MS` in `src/worker.js` if you want it shorter.

Raise `max_instances` and generate more invite codes only once you've watched
real usage and are comfortable with what it costs.

## What this doesn't do

- It doesn't let tenants see or affect each other - each tenant's
  `OCTO_ARMS_SECRET`/`OCTO_ARMS_APPROVE_SECRET` only ever reaches that
  tenant's own Durable Object and container.
- It doesn't change anything about Octo-Arms itself - same `feature_propose`
  code scan, same approval gate, same dual-secret model, now just running
  per-tenant instead of on your own kasa.
- It doesn't give you a dashboard of who has an instance or what they're doing
  with it. `wrangler kv key list --binding=TOKENS` shows the raw routing
  table if you need to look.
