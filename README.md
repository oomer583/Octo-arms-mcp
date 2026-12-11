# 🐙 Octo-Arms

[![CI](https://github.com/oomer583/octo-arms-mcp/actions/workflows/test.yml/badge.svg)](https://github.com/oomer583/octo-arms-mcp/actions/workflows/test.yml)
![tests](https://img.shields.io/badge/tests-29%20passing-brightgreen)
![license](https://img.shields.io/badge/license-MIT-blue)
![node](https://img.shields.io/badge/node-%E2%89%A518.15-339933?logo=nodedotjs&logoColor=white)
![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![MCP](https://img.shields.io/badge/MCP-server-8A2BE2)

**One brain. Many arms.** 🧠🐙 A zero-dependency [MCP](https://modelcontextprotocol.io) server that gives an AI assistant a persistent memory and a set of pluggable tools, running on your own machine.

- 🧠 **Remembers across chats.** A small knowledge graph (events, projects, decisions, ideas, people, notes, connected by named links) stored in one JSON file you own.
- 🐙 **Arms are just files.** Drop a `.js` file into `arms/` and its tools appear. The included arms are `memory` and `host` (read-only machine status).
- 📦 **No dependencies.** Plain Node.js (18.15 or newer), no `npm install`.
- 🔒 **Safe by default.** Listens on `127.0.0.1`, requires a long secret, limits request size, and refuses to store anything that looks like a password or API key.

> 🌱 Status: early (v0.3). It started as a private assistant used every day and was cleaned up for sharing. The server, the arms, the approval gate and the setup script are covered by 44 tests (`npm test`).

## 🚀 Quick start

Needs Node 18.15 or newer. Nothing else to install.

```bash
git clone https://github.com/oomer583/octo-arms-mcp
cd octo-arms-mcp
npm run setup      # creates .env with two fresh random secrets (never overwrites an existing .env)
node server.js
```

Or, one command for all of the above plus installing deps, running the tests, and starting it: `curl -fsSL https://raw.githubusercontent.com/oomer583/Octo-arms-mcp/main/setup.sh | bash` (see [`setup.sh`](setup.sh)).

You should see `Octo-Arms ready on 127.0.0.1:3333 with 17 tools`.

The setup prints your MCP endpoint once: `http://127.0.0.1:3333/mcp/<OCTO_ARMS_SECRET>`. You can also send `Authorization: Bearer <OCTO_ARMS_SECRET>` to `/mcp`. Treat it like a password.

### 🔌 Connect an AI assistant

Use any MCP client that supports remote HTTP servers. If your client runs on another machine (for example a hosted chat app), the server has to be reachable from the internet, which needs a tunnel such as Cloudflare Tunnel, Tailscale Funnel or ngrok. Read **Security** below first.

Then give the assistant the memory instructions in [`docs/memory-skill.md`](docs/memory-skill.md) - paste its body into any assistant's custom instructions, or if you use Claude, drop the whole file into your skills folder as-is. They teach it *when* to look things up, *when* to write, and what never to store. The tools alone are not enough: without those rules the assistant will not know to use memory at the right moment. **Only tested against Claude so far** - other assistants may read MCP tool descriptions and these instructions differently; if you try one, we'd like to hear how it went.

## ☁️ Running it without a server of your own

Three different needs, three different answers - pick the one that's actually yours:

- **"I just want it reachable from my phone too, not only when my laptop is open."** Deploy your own, fully separate instance to Render's free tier, one click:

  [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/oomer583/Octo-arms-mcp)

  This is your own private instance - nobody else's traffic touches it, nobody else sees your memory. Render generates your two secrets automatically. It will also ask for an Upstash URL and token (see below) in the same deploy screen - optional, but without it your memory resets every time the free instance spins down from inactivity. After it deploys, open the service's **Environment** page on Render to copy your generated `OCTO_ARMS_SECRET`.

- **"My memory keeps resetting."** That's the free host wiping its disk on restart, not a bug. Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (free account at [upstash.com](https://upstash.com), no card needed) in your `.env` or host's environment variables. Every memory write mirrors to Upstash in the background; on startup, Octo-Arms pulls the latest copy down before it starts accepting requests. Leave both blank to disable this - nothing changes for anyone running on their own always-on machine, since a real disk never needed this in the first place.

- **"I want to hand Octo-Arms to other people, each with their own isolated instance, without any of them touching my own kasa."** That's a different, heavier setup (one container per person, invite codes). See [`cloudflare/README.md`](cloudflare/README.md).

## 🛠️ Tools

| Tool | What it does |
|---|---|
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
| `video_watch` | Send a video to your own video service; get a timestamped transcript and a 12-frame contact sheet (read-only) |
| `webhook_send` | Send one JSON event to a configured URL (approval needed) |

Node types: `event`, `project`, `decision`, `idea`, `person`, `note`. A title is up to 120 characters and a summary up to 1500; longer notes should be split into linked nodes.

## 🐙 Add an arm

Copy [`arms/_example.js`](arms/_example.js) to `arms/yourthing.js`, edit it, restart. Each tool has a `name`, a `description` (tell the model when to use it and what it must never do), an `inputSchema` and a `handler`. Set `OCTO_ARMS_ARMS=memory,host` to load only some arms.

If an arm changes something in the world (sends, deletes, posts, restarts), enforce the safety rules in code, with a required `confirm` argument and an allow-list, instead of trusting the tool description alone.

## 🌱 Letting Octo-Arms propose its own arms

`feature_propose` lets the model write a brand-new arm and hand it to you, instead of you copying `arms/_example.js` by hand. Three things all have to hold before the new arm ever runs:

1. The tool's own description tells the model to refuse outright, and write nothing, if the feature would run an OS/shell command (`ipconfig`, `ping`, a terminal, `cmd`/`powershell`/`bash`, and so on) or reach outside what it needs.
2. [`lib/selfdev.js`](lib/selfdev.js) scans the proposed code in JavaScript and rejects it, before anything is written, if it requires `child_process`, `vm`, `worker_threads` or `inspector`, calls `process.binding`, `eval`, or the `Function` constructor - the only ways Node code can run an OS command or arbitrary code. It also rejects code that does not parse or does not export `{ tools: [...] }`.
3. What passes is written to a staging file under `<OCTO_ARMS_HOME>/pending-arms/` - nowhere near `arms/` yet - so you can open and read the whole thing yourself. Moving it into `arms/` goes through the same approval gate as `toolbox_update` (`feature_propose` → pending id → you approve on `/approve/<OCTO_ARMS_APPROVE_SECRET>`). A new arm still needs `node server.js` restarted afterwards to actually load, same as any arm you write by hand.

Read the staged file before you approve it. The code scan blocks the obvious ways to reach the OS or run arbitrary code; it does not review the logic, and a careless or malicious arm could still do something unwise with the tools it does use (overwrite the wrong file, call an unexpected URL). Approving is a real code review, not a formality.

**If you don't read code**, approving based on a file you can't parse isn't a review, it's a guess wearing a review's clothes. So `feature_propose` also runs [`selfdev.describeCode`](lib/selfdev.js) over the code and attaches the result - a plain-English list of what it actually reaches outside itself (network hosts it calls, environment variables it reads, files it writes) - to the approval. That list is what shows up in the push notification and the `/approve/<secret>/<id>` review link (see "Approval gate" above), so the thing you're deciding on is "does this touch a host and a variable I didn't expect", not raw JavaScript. It's still a text scan, not execution - obfuscated or runtime-built code can hide from it, which is exactly why it's a supplement to reading the file, not a replacement for the approval step itself.

## 🩺 Error diagnosis without an AI inside Octo-Arms

`diagnose_error` and `diagnose_log` do not contain a model and do not guess. They do three plain things:

1. Look the error text up in [`knowledge/known-errors.json`](knowledge/known-errors.json), a data file. Each entry has the matching text, the cause, the fix, a source link and how sure the entry is.
2. Check the installed versions of a few allow-listed programs (`deno`, `ffmpeg`, `node`) against the documented minimum. The data file cannot add programs to that list.
3. Return the evidence, with secrets, user names, IPs and e-mail addresses removed, to the assistant that called Octo-Arms. If nothing matches, the answer says so and the assistant reasons from the evidence.

This only knows the errors in the table. Add an entry each time you meet a new one, with a source. Log text is untrusted: the output is labelled so, and no tool ever runs anything taken from it.

`diagnose_log` reads only `.log`, `.txt`, `.out` and `.err` files inside folders you list in `OCTO_ARMS_LOG_DIRS` (separated by `;` on Windows, `:` elsewhere). Paths outside those folders and symlinks that point out of them are refused. Octo-Arms cannot see the errors of other programs on its own; it sees what is pasted to it, its own arms, and those folders.

## 🎬 Watching videos

`video_watch` sends a video to a service you run (`OCTO_ARMS_VIDEO_SERVICE_URL`, optional `OCTO_ARMS_VIDEO_SERVICE_TOKEN`) and gives the assistant two things: a transcript with timestamps and one image holding 12 frames in a 4x3 grid, so it can follow what is on screen as well as what is said. The service contract is a single JSON request and response, described at the top of [`arms/video.js`](arms/video.js).

Octo-Arms itself never fetches or downloads videos. The reference service, [`examples/local-video-service.js`](examples/local-video-service.js), works on video files on your own computer: it reads only folders you list in `VIDEO_SERVICE_DIRS`, builds the contact sheet with `ffmpeg`, and uses a `.srt` or `.vtt` file with the same name as the transcript. It needs `ffmpeg` and `ffprobe` installed.

```bash
VIDEO_SERVICE_DIRS=/path/to/videos node examples/local-video-service.js
# in .env:  OCTO_ARMS_VIDEO_SERVICE_URL=http://127.0.0.1:3340/
```

Whatever else you connect behind that address is your responsibility, including the terms of any website it touches.

## 🧰 The tools folder

Octo-Arms keeps programs it manages in `<OCTO_ARMS_HOME>/tools` (default `~/.octo-arms/tools`) and starts them by full path. It never changes your system installation or PATH. Today it can manage Deno.

`toolbox_update` downloads the official release from GitHub (host allow-list checked on every redirect), checks the sha256 published next to the archive, runs the new program to confirm its version, and only then switches to it. The previous version is kept and `toolbox_rollback` returns to it. Both tools go through the approval gate. The checksum comes from the same release page as the archive, so it catches corrupt or swapped downloads, not a compromised release.

Other programs, including n8n, still use their own installation unless you point them at the Octo-Arms copy. Tested on Linux with real downloads; the Windows and macOS paths use the system `tar` and have not been tested.

## ✅ Approval gate

Arms that change things in the real world (sending, posting, deleting) must not rely on a sentence in the tool description. Octo-Arms enforces approval in code:

1. The model calls a gated tool, for example `webhook_send`. Nothing runs. It gets an approval id.
2. A human releases or cancels it on a separate endpoint, with a separate secret the model never holds:

```
curl -X POST http://127.0.0.1:3333/approve/<OCTO_ARMS_APPROVE_SECRET> -d '{"action":"list"}'
curl -X POST http://127.0.0.1:3333/approve/<OCTO_ARMS_APPROVE_SECRET> -d '{"action":"approve","id":"<id>"}'
curl -X POST http://127.0.0.1:3333/approve/<OCTO_ARMS_APPROVE_SECRET> -d '{"action":"deny","id":"<id>"}'
```

3. Each approval is single use, expires after 10 minutes (`OCTO_ARMS_APPROVAL_TTL_MIN`), and runs exactly the arguments that were proposed.

If `OCTO_ARMS_APPROVE_SECRET` is missing, or equal to `OCTO_ARMS_SECRET`, gated tools refuse to run. To gate your own arm, call `gate.propose(name, args, run)` from `lib/gate.js`.

**Approving from your phone.** Typing a `curl` command every time is fine from a terminal, not from a phone. If `OCTO_ARMS_WEBHOOK_URL` is set (see below), the moment anything is proposed, Octo-Arms also posts an `approval_needed` event to that webhook - if your webhook already turns into a push notification (n8n → your phone, same as any other event here), you get a tap-to-review notification instead of a reminder to go find a terminal. If `OCTO_ARMS_PUBLIC_URL` is also set (the address this server is actually reachable at, e.g. `https://your-app.onrender.com` or your home server's own address), that event carries three ready-made links:

```
GET  /approve/<OCTO_ARMS_APPROVE_SECRET>/<id>          - read-only: the full proposal, so you
                                                           know what you're approving before you tap
GET  /approve/<OCTO_ARMS_APPROVE_SECRET>/<id>/yes      - approve
GET  /approve/<OCTO_ARMS_APPROVE_SECRET>/<id>/no       - deny
```

These still need the same `OCTO_ARMS_APPROVE_SECRET` the model never holds - the model can't build or guess them. The tradeoff is the one every one-tap email/notification link has: if whatever carries the notification pre-fetches links (some chat apps and link-preview bots do, for the sake of showing a thumbnail), that fetch could resolve `yes` or `no` before you ever read it. The read-only review link is safe to pre-fetch; the `yes`/`no` ones are not, if your notification channel does that. A direct phone push (not routed through a chat client) does not have this problem. If you'd rather not take that tradeoff at all, keep using the `curl` commands above - nothing about them changes.

The `webhook_send` arm posts one JSON event to `OCTO_ARMS_WEBHOOK_URL` (an n8n webhook, your own video agent, anything) the same way, except that one only fires *after* you approve it, carrying the event and payload you approved - `approval_needed` fires *before*, carrying the proposal. The URL comes from configuration, never from the model.

## 🛡️ Security

- Anyone who has your URL (or token) can read and write your memory. Treat `OCTO_ARMS_SECRET` like a password, and rotate it if it leaks (it also appears in tunnel and proxy logs when used in the URL path; prefer the Bearer header where your client allows it).
- Keep the default `OCTO_ARMS_HOST=127.0.0.1`. Expose it only through a tunnel you control.
- The memory file contains whatever you chose to save, which may be personal. `data/` is in `.gitignore`; keep it that way and never commit it.
- The built-in secret filter is a safety net, not a guarantee. Do not ask the assistant to store credentials.
- No arm in this repo runs shell commands built from tool arguments. Keep it that way in arms you write.

## 🧪 Tests

```bash
npm test
```

## 🤝 How this was made

Built with help from Claude (Anthropic) for code review, hardening and documentation. Zero third-party libraries or services are used at runtime.

## 📜 License

MIT, see [LICENSE](LICENSE).
