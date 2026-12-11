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

## One-time setup: one command

You need a Cloudflare account with Containers enabled, and this repo cloned
locally (Wrangler builds the Docker image from your local checkout; it does
not fetch from GitHub itself).

```bash
cd cloudflare
./deploy.sh
```

That's the whole setup. The one thing it asks you for is a Cloudflare API
token (not the usual browser login - this script reads wrangler's output back
to pull out the KV id and the deployed URL automatically, which only works
with a token, not an interactive browser session). It'll print exactly where
to make one and which template to pick when you reach that step; paste it in
once, it's used for this run only and never written to disk. From there it
creates the KV namespace and writes its id into `wrangler.jsonc` itself (you
never see or paste an id anywhere), generates a random invite code and sets it
as a secret, deploys, then uses that same code to provision one ready demo
instance and prints its `mcpUrl` - **that is the one thing you hand to a judge
or a friend**. They paste a URL into their MCP client. Nothing to run, no code
to type, no id anywhere on their end.

Safe to re-run: it skips the KV step if `wrangler.jsonc` already has a real id.

Want to give out a key by hand later instead of using the one `deploy.sh`
already made? See "Giving someone a key" below - same single `curl`, just a
fresh invite code each time (`deploy.sh` prints the one it used, but that one
is already spent on the demo instance).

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

- There is no Cloudflare-native concurrency cap for this setup (`max_instances`
  only exists for the plain `default` scheduling policy, not the
  `durable_object` one this uses - wrangler rejects it here). The real cap is
  simpler: **how many codes you put in `INVITE_CODES` is how many tenants can
  ever exist.** Each code works once. Don't generate more codes than you're
  comfortable having running concurrently.
- Invite codes are checked server-side; without a valid, unused code
  `/provision` refuses outright (403), so nobody can self-serve a container
  without a code you handed out.
- `instance: 'lite'` (the smallest container size, set in `src/worker.js`'s
  `container.start()` call) and a 15-minute inactivity timeout keep an idle
  tenant from burning compute - see `INACTIVITY_TIMEOUT_MS` in
  `src/worker.js` if you want it shorter.

Generate more invite codes only once you've watched real usage and are
comfortable with what it costs.

## Killing a key (someone misused it, or judging is over)

There's no auth beyond knowing the secret, so if a URL leaks somewhere you
don't control, the only real fix is making that secret stop working:

```bash
cd cloudflare
npx wrangler kv key delete --binding=TOKENS "mcp:<the secret from the URL>"
npx wrangler kv key delete --binding=TOKENS "approve:<its approve secret, if you also made one>"
```

That tenant's URL returns 404 immediately. Its container keeps running until
its own inactivity timeout, then stops on its own - nothing else to clean up.
If you handed out a demo URL for judging, do this right after judging ends,
whether or not anything went wrong - a dead link is a safer default than one
nobody's watching.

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
