# 🐙 Octo-Arms

[![CI](https://github.com/oomer583/octo-arms-mcp/actions/workflows/test.yml/badge.svg)](https://github.com/oomer583/octo-arms-mcp/actions/workflows/test.yml)
![tests](https://img.shields.io/badge/tests-139%20passing-brightgreen)
![license](https://img.shields.io/badge/license-MIT-blue)
![node](https://img.shields.io/badge/node-%E2%89%A518.15-339933?logo=nodedotjs&logoColor=white)
![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![MCP](https://img.shields.io/badge/MCP-server-8A2BE2)

**One brain. Many arms.** 🧠🐙 A zero-dependency [MCP](https://modelcontextprotocol.io) server that gives an AI assistant a persistent memory and a set of pluggable tools, running on your own machine - and can grow new tools by itself, safely, when you ask for one in plain language.

- 🧠 **Remembers across chats.** A small knowledge graph (events, projects, decisions, ideas, people, notes, connected by named links) stored in one JSON file you own.
- 🌱 **Grows its own arms.** Ask for a new capability in plain language; it gets written, scanned, sandbox-tested, and reviewed by you before it ever runs. No restart needed once approved.
- 📦 **No dependencies.** Plain Node.js (18.15 or newer), no `npm install`.
- 🔒 **Safe by default.** Listens on `127.0.0.1`, requires a long secret, gates anything that changes the real world behind human approval, and refuses to store anything that looks like a password or API key.

> 🌱 Status: early (v0.3). It started as a private assistant used every day and was cleaned up for sharing. Covered by 139 tests (`npm test`).

## 🎬 Demo video

[![Watch the Octo Arms demo on YouTube (2:53)](docs/demo-video.png)](https://www.youtube.com/watch?v=EKNLJ91MilE)

Click the image to watch on YouTube (2:53). The opening is an original animation; the middle is a recorded terminal session in which a scripted test client talks to the server over MCP (the approval step there is scripted for the demo); the final part (propose, review, approve) uses real output captured from the server. Secrets and approval links are hidden on purpose.

<sub>Film made with OpenAI Codex, directed by GamerzArtist. Narration: Kokoro TTS (voice af_heart, by hexgrad). Music: an original composition synthesized in Python. Final section and editing: Claude (Anthropic).</sub>

## Verify the workflow locally

Run `npm run judge-lab` to open a real local human-review workflow: recall linked evidence, clarify conflicting examples, explicitly deny one request, approve a **fresh** request, run the new tool on unseen input, and restart to verify persistence. It uses synthetic data and the actual MCP HTTP server, no hosted service or model required. `npm run proof` runs the same flow non-interactively via synthetic form submissions. See [the judge lab](docs/judge-lab.md) and [its scoped before/after evaluation](docs/genhacks-evaluation.md). The smaller socket-free [handler walkthrough](docs/genhacks-proof.md) remains available.

This proposed quality pass builds on Ömer’s existing graph memory, recipes, approval gate, and sandbox. The new improvements are narrower: consistent multilingual search, conflict diagnosis for recipes, timestamped approval receipts, accurate recent-log evidence, bounded UTF-8-safe HTTP requests, and an optional explicit human confirmation flow. AI-assisted contributions are credited separately below.

## 🚀 Quick start

Needs Node 18.15 or newer. Nothing else to install.

```bash
git clone https://github.com/oomer583/octo-arms-mcp
cd octo-arms-mcp
npm run setup      # creates .env with two fresh random secrets (never overwrites an existing .env)
node server.js
```

Or, one command for all of the above plus installing deps, running the tests, and starting it: `curl -fsSL https://raw.githubusercontent.com/oomer583/Octo-arms-mcp/main/setup.sh | bash` (see [`setup.sh`](setup.sh)).

You should see `Octo-Arms ready on 127.0.0.1:3333 with 22 tools`. The setup prints your MCP endpoint once: `http://127.0.0.1:3333/mcp/<OCTO_ARMS_SECRET>` (or send `Authorization: Bearer <OCTO_ARMS_SECRET>` to `/mcp`). Treat it like a password.

**Connecting an AI assistant:** use any MCP client that supports remote HTTP servers. If your client runs on another machine (a hosted chat app, say), the server has to be reachable from the internet - a tunnel such as Cloudflare Tunnel, Tailscale Funnel or ngrok. Read **Safety** below first. Then give the assistant [`docs/octo-arms-skill.md`](docs/octo-arms-skill.md) - paste the body into its custom instructions, or if you use Claude, drop the file into your skills folder as-is. Without it, the assistant won't know to use memory at the right moment, will show you code instead of proposing it as an arm, or won't know what to do when something comes back `NOT EXECUTED`. As arms get added at runtime, their own usage notes build up in [`docs/arms-skill.md`](docs/arms-skill.md) too - the skill above points to it. **Only tested against Claude so far** - if you try a different assistant, we'd like to hear how it went.

**Running it without a server of your own:**

- **"I want it reachable from my phone too, not only when my laptop is open."** Deploy your own, fully separate instance to Render's free tier, one click - nobody else's traffic touches it, nobody else sees your memory. Render generates your two secrets automatically; it also asks for an Upstash URL and token (next bullet) in the same deploy screen.

  [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/oomer583/Octo-arms-mcp)

- **"My memory keeps resetting" (or a self-added arm disappeared).** That's the free host wiping its disk on restart, not a bug. Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (free account at [upstash.com](https://upstash.com), no card needed). Every memory write, every arm approved via `feature_propose`, and every recipe approved via `recipe_propose` mirrors to Upstash in the background; on startup, Octo-Arms pulls the latest copy of all three down first (restored recipes are re-validated before they touch the disk). Leave both blank on your own always-on machine - a real disk never needed this.

## 🛠️ Tools

| Tool | What it does |
|---|---|
| `memory_recall` | Rank notes by topic (typo-tolerant, multilingual) and follow one hop of links, with source IDs. Read-only, not available on the public demo |
| `memory_search` | Find nodes by words; empty query returns the newest nodes |
| `memory_get` | Open one node with its links (depth 1 or 2) |
| `memory_save` | Write a node and link it to existing ones |
| `memory_link` | Add a relation between two nodes |
| `memory_update` | Edit title, summary or tags |
| `memory_delete` | Delete a node and its links |
| `host_status` | CPU, RAM, disk, uptime of the host (read-only) |
| `diagnose_error` | Look an error up in a table of known errors, check tool versions, return redacted evidence (read-only) |
| `diagnose_log` | Same for the end of a log file in a folder you allowed (read-only) |
| `toolbox_status` | Tools in Octo-Arms's own tools folder and on the system (read-only) |
| `toolbox_update` | Install or update a tool in Octo-Arms's own folder (approval needed) |
| `toolbox_rollback` | Go back to the previous version (approval needed) |
| `feature_list` | Names of the arms Octo-Arms already has (read-only) |
| `feature_propose` | Propose a brand-new arm; code-scanned, staged for human review, approval needed |
| `feature_remove` | Remove a previously self-added arm by name; refuses built-in arms outright, approval needed |
| `recipe_preview` | Learn a simple text transformation (trim, upper/lower case, remove duplicates, sort, checklist/bullets/numbers) from 1-4 input/output examples (read-only) |
| `recipe_propose` | Install the learned transformation as a new `arm_<name>` tool - no code, only a fixed list of steps (approval needed) |
| `recipe_remove` | Remove an installed recipe tool (approval needed) |
| `webhook_send` | Send one JSON event to a configured webhook target, by name (approval needed) |
| `webhook_targets` | Names of the webhook targets configured in `.env` (read-only) |

**Recipes** are the safe, code-free way to grow a small tool: the model only picks from eight fixed text operations, the human approves the exact steps, and the result is stored as a tiny JSON file in `data/recipes/`, mirrored to Upstash like memory and self-added arms. Recipes and `memory_recall` contributed by GamerzArtist.

Memory node types: `event`, `project`, `decision`, `idea`, `person`, `note`. A title is up to 120 characters and a summary up to 1500; longer notes should be split into linked nodes.

`diagnose_error`/`diagnose_log` don't contain a model: they look the error up in [`knowledge/known-errors.json`](knowledge/known-errors.json), check a few allow-listed tool versions against the documented minimum, and return redacted evidence (recognized credential, username/path, IP and email patterns; check before sharing) for the assistant to reason from - or say plainly that nothing matched. Both diagnostic tools examine the most recent complete lines (up to 20,000 characters), with numbered trigger evidence and explicit truncation metadata. `diagnose_log` only reads `.log`/`.txt`/`.out`/`.err` files inside folders listed in `OCTO_ARMS_LOG_DIRS`; anything outside those folders, or a symlink pointing out of them, is refused.

`toolbox_update`/`toolbox_rollback` manage programs under `<OCTO_ARMS_HOME>/tools` (default `~/.octo-arms/tools`) by full path, never touching your system installation or PATH - today, Deno. Updates download the official GitHub release (host allow-list checked on every redirect), verify the published sha256, and run the new binary to confirm its version before switching; the previous version is kept for rollback.

## 🌱 Growing itself

Ask whatever AI you have connected for a new tool in plain language ("I want an arm that checks the weather", or "give yourself a tool to watch videos by sending them to a transcription service I run") - not by writing the JS yourself. It calls `feature_propose`, and from there it's out of its hands:

1. The tool's own description tells the AI to refuse outright, and write nothing, if the feature would run an OS/shell command or reach outside what it needs.
2. [`lib/selfdev.js`](lib/selfdev.js) scans the code and rejects it, before anything is written, if it requires `child_process`, `vm`, `worker_threads` or `inspector`, calls `process.binding`, `eval`, or the `Function` constructor - or if it doesn't parse or doesn't export `{ tools: [...] }`.
3. What passes is actually run once: [`lib/sandbox.js`](lib/sandbox.js) spawns it in a throwaway directory with fake, placeholder secrets, intercepts every network call and file access outside that directory (recorded, never made), and calls each tool with a generated sample input. A crash, a hang, or an unexpected network call shows up as a fact ("tried to reach evil.example.com"), not a theory you'd have to read code to notice.
4. A plain-English static scan (`describeCode`) lists network hosts, environment variables, and files the code touches, in sentences, not JSON.
5. What passes all of that is staged, not written to `arms/` yet - moving it there goes through the same approval gate as `toolbox_update` (see **Safety** below).

**The approval decision isn't "can I read this JavaScript."** The push notification and the review link show the sandbox's findings and the static scan's findings in plain sentences - that's what you're actually deciding on. None of this is a guarantee: the sandbox isolates secrets by faking anything whose env var name looks secret-shaped (not a fixed list - a secret added later is faked automatically too), blocks `require("child_process"/"vm"/"worker_threads"/"inspector")` outright however the module name is built (not just a text match - this is enforced in the real `require()` machinery), and fakes network/file access as *this project's own code* touches it - but it is still not a real OS-level container; a determined arm that found some other way out (a native addon, a raw syscall) is not stopped by this. Read the staged file too if you can.

**Approving it is the whole thing - no restart.** The moment you approve, the new arm is written to `arms/` and hot-reloaded into the already-running process, so the AI that proposed it can call it in the same conversation. It also writes down how to use it: `feature_propose` requires a `usage_note`, appended to [`docs/arms-skill.md`](docs/arms-skill.md) once approved - a growing file of "what every self-added arm is for." And it survives a restart, not just a reload: on a free-tier host whose disk gets wiped, `lib/remotearms.js` mirrors each approved arm's code to the same Upstash store memory uses (see **Quick start** above) and restores it on startup, before anything is baked into `arms/`.

**Getting rid of one is the same shape.** `feature_remove` takes an arm's name, refuses outright (no approval step at all) if it's a built-in arm instead of a self-added one, and otherwise goes through the identical human-approval gate before it deletes the file and hot-reloads the tool list.

**Writing an arm by hand instead:** copy [`arms/_example.js`](arms/_example.js) to `arms/yourthing.js`, edit it, restart (a hand-written file skips the pipeline above entirely - you are the review). Each tool has a `name`, a `description`, an `inputSchema` and a `handler`. Set `OCTO_ARMS_ARMS=memory,host` to load only some arms. If an arm changes something in the world, enforce the safety rules in code (a `confirm` argument, an allow-list) instead of trusting the tool description alone.

## ✅ Safety

Arms that change things in the real world (sending, posting, deleting) must not rely on a sentence in the tool description. Octo-Arms enforces approval in code: the model calls a gated tool (`webhook_send`, `toolbox_update`, `feature_propose`), nothing runs, and it gets a pending id. A human releases or cancels it on a separate endpoint, with a separate secret the model never holds:

**This is not the same as an assistant that "asks before acting."** Many AI products already prompt for confirmation before a risky step, and that is a real, useful behavior - but it is a behavior. It lives in that product's own client code, it only works because the model follows its instructions, and it does not travel with the model to a different client, a different harness, or a modified system prompt. Octo-Arms's gate is not instructions the model is asked to follow; it is a second secret (`OCTO_ARMS_APPROVE_SECRET`) that the model is never given and the approval endpoint never accepts the model's own secret for. A gated tool's code literally does not run until that second secret shows up on a separate channel - there is no version of the model, cooperative or compromised, well-behaved or jailbroken, that can produce it. The question worth asking of any "AI asks permission" feature is "who holds the key, and can the thing being supervised forge it" - here the answer is: the human alone, and no.

```
curl -X POST http://127.0.0.1:3333/approve/<OCTO_ARMS_APPROVE_SECRET> -d '{"action":"list"}'
curl -X POST http://127.0.0.1:3333/approve/<OCTO_ARMS_APPROVE_SECRET> -d '{"action":"approve","id":"<id>"}'
curl -X POST http://127.0.0.1:3333/approve/<OCTO_ARMS_APPROVE_SECRET> -d '{"action":"deny","id":"<id>"}'
```

Each approval is single use, expires after 10 minutes (`OCTO_ARMS_APPROVAL_TTL_MIN`), and runs exactly the arguments that were proposed. `approval_status` distinguishes `pending` from `running`, reports the review deadline and action timestamps, and never treats an unknown receipt as success. If `OCTO_ARMS_APPROVE_SECRET` is missing, or equal to `OCTO_ARMS_SECRET`, gated tools refuse to run. To gate your own arm, call `gate.propose(name, args, run)` from `lib/gate.js`.

**Approving from your phone.** Typing `curl` every time is fine from a terminal, not from a phone. The moment anything is proposed, Octo-Arms pushes through whichever of these you've configured - any combination:

- `OCTO_ARMS_DISCORD_WEBHOOK_URL` and/or `OCTO_ARMS_TELEGRAM_BOT_TOKEN` + `OCTO_ARMS_TELEGRAM_CHAT_ID` - straight to Discord/Telegram's own API, no middleman, no second process to host anywhere.
- `OCTO_ARMS_WEBHOOK_URL` (+ optional token) - the original generic channel: one JSON POST, for an n8n workflow or any relay you already have.

**Multiple webhook targets.** `webhook_send` isn't limited to the one destination above. Add `OCTO_ARMS_WEBHOOK_URL_<NAME>` (+ optional `OCTO_ARMS_WEBHOOK_TOKEN_<NAME>`) for as many named targets as you want - one per automation (your Telegram bot's n8n trigger, a second MCP-capable service, anything that takes a webhook). The model picks a target by name (`webhook_targets` lists what's configured) and never supplies a URL itself; with only one target configured, naming it is optional. Each call still goes through the same approval gate as everything else - adding targets never bypasses it.

If `OCTO_ARMS_PUBLIC_URL` is also set, that push carries three ready-made links (`/approve/<secret>/<id>` to review read-only, `/<id>/yes` to approve, `/<id>/no` to deny) - still gated by `OCTO_ARMS_APPROVE_SECRET`, which the model never holds. **Recommended for new installations: `OCTO_ARMS_APPROVAL_LINK_MODE=confirm`.** In this opt-in mode every notification link is a read-only preview. A browser opens an authenticated review sheet showing the request, exact data, review deadline and decision buttons; a separate form submission with a request-bound token is required to settle it. The existing authenticated JSON approval API still works. The default `legacy` mode retains the original one-tap `/yes` and `/no` behavior for compatibility, including its link-prefetch risk; Discord and Telegram links retain preview suppression. Set `OCTO_ARMS_PUBLIC_URL` to the real HTTPS origin behind a reverse proxy. Treat the review URL as a bearer credential (it can appear in browser history and proxy logs); do not share it. No software change replaces human judgment or a real OS isolation boundary.

**Other defaults worth knowing:**

- Anyone who has your URL (or token) can read and write your memory. Treat `OCTO_ARMS_SECRET` like a password, and rotate it if it leaks (it also appears in tunnel/proxy logs when used in the URL path - prefer the Bearer header where your client allows it).
- Keep the default `OCTO_ARMS_HOST=127.0.0.1`. Expose it only through a tunnel you control.
- `data/` (your memory file) is in `.gitignore` - keep it that way, never commit it. The built-in secret filter is a safety net, not a guarantee; don't ask the assistant to store credentials.
- No arm in this repo runs shell commands built from tool arguments. Keep it that way in arms you write.

## 👀 Try the live demo

`/mcp/demo` is a fixed, public MCP connection - no secret, nothing special to access it, for situations where a link *can't* require special permission (a hackathon's "try it out" field, a reviewer who won't set up a header). Paste this straight into Claude's (or any MCP client's) connector settings:

```
https://octo-arms-mcp.onrender.com/mcp/demo
```

It's scoped server-side to exactly `feature_propose`, `feature_list` and `approval_status` - nothing else (memory, webhook, toolbox) is reachable from it. A visit, or a call, runs the identical pipeline described in **Growing itself** above - nothing submitted there ever actually executes, it only ever reaches "waiting for human approval." Rate-limited per IP (`OCTO_ARMS_DEMO_RATE_LIMIT`, default 5 per 15 minutes) so it can't be used to spam the real approval webhook.

**We recommend installing Octo-Arms on your own computer or server rather than relying on this.** What's above is a demo, put up for this hackathon so a judge can try something real without setting anything up - it is not how Octo-Arms is meant to run day to day. Being honest about what a shared, free-tier demo costs you that your own install wouldn't:

- **The first request after a while can be slow.** The free host spins the container down after inactivity; waking it back up can take something like 30-60 seconds before it answers at all. Your own machine or a paid host never sleeps, so this delay doesn't exist there.
- **It's shared with everyone else trying the demo right now**, not just you - including the rate limit (5 proposals per 15 minutes, per address) and the approval queue. Your own install is yours alone.
- **Only `feature_propose`, `feature_list` and `approval_status` are reachable** here, by design (see **Safety** above) - memory, the webhook arm, and everything else in the **Tools** table only exist on a real connection with your own secret.
- **Memory and self-added arms go through Upstash's free-tier Redis over the network** instead of a local file, so every read/write on the demo has extra round-trip latency a real disk doesn't have - and depends on a third party's free tier staying up.
- None of this is a bug in the code above; it's what a free, shared, public demo environment costs. Run it yourself and all of it goes away.

## 🧪 Tests, credits, license

```bash
npm test
```

Built with help from Claude (Anthropic) for code review, hardening and documentation. The GenHacks quality-pass contribution was directed by GamerzArtist with OpenAI GPT-6.2 Astra Ultra coding and review assistance; it does not replace or claim the original work. The local core has zero third-party package dependencies; remote mirrors and delivery services are optional. MIT, see [LICENSE](LICENSE).
