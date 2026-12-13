# Octo-Arms

**One brain. Many arms.** Give an AI assistant a memory it can cite and teach it a new tool by example. This is the v0.4 preview. The [original project and demo](#original-demo) are by Ömer.

[Try the playground](https://octo-arms.gamerzartist.chatgpt.site/#lab) · [Watch the 2:30 preview](https://octo-arms.gamerzartist.chatgpt.site/#film) · [Read the engineering review](docs/review.md)

Tomorrow is the robotics fair. You remember the project name. Someone else picked an accessible entrance and a meeting time. Both decisions are in last week's chat.

If you saved those decisions and linked them to the project, `memory_recall` can bring all three notes back in one call, even after a restart. Each result identifies the note and the link that led to it. Next, show Octo-Arms how to turn a list of parts into a checklist. It can ask about an ambiguous example and propose a reusable tool. You decide whether to install it.

## See it work in under a minute

Use a maintained Node.js release such as 24. The compatibility floor is 18.15. The server and test suite have no third-party npm dependencies.

```sh
git clone --single-branch --branch feat/build4all-proof https://github.com/oomer583/Octo-arms-mcp.git
cd Octo-arms-mcp
npm run demo
```

The demo runs a real [Model Context Protocol](https://modelcontextprotocol.io/) server over loopback HTTP, using temporary storage, a scripted client and a separate test approver. It uses synthetic data and needs no accounts, model or API keys. It checks each result and removes its temporary files.

| What to watch | What the demo checks |
| --- | --- |
| Save and restart | The project, entrance and time survive. |
| Teach by example | 96 possible pipelines narrow to two, then one. |
| Deny a request | The restricted server still has 11 tools. |
| Approve a fresh request | `tools/list` returns a twelfth tool, `arm_pack_list`. |
| Use new input and restart | The duplicate wheel disappears from both runs. A separate approved removal retires the tool. |

Run `npm run session` for the terminal view recorded in the film, or `node scripts/demo.js --json` for machine-readable evidence. The [playground](https://octo-arms.gamerzartist.chatgpt.site/#lab) runs the same ranking and synthesis code on sample data in the browser. It cannot install tools or access your server.

## Use your own assistant

1. In a reviewed checkout, run `npm run setup`. It creates a private `.env` with two independent random secrets. It leaves an existing file alone. See [.env.example](.env.example) for the settings.
2. For just the demonstrated capabilities, set `OCTO_ARMS_ARMS=memory,approval,recipes` in `.env`. Leaving it blank loads all eligible local modules, including custom code.
3. Run `npm start`. The default address is `127.0.0.1:3333`. A clean, unrestricted checkout lists 22 built-in tools. The restricted configuration lists 11.
4. Configure a trusted HTTP MCP client to POST to `http://127.0.0.1:3333/mcp` with `OCTO_ARMS_SECRET` as its bearer token. Store the value in the client's secret settings. Keep credentials out of URLs, prompts and recordings. Give your assistant the [usage guide](docs/octo-arms-skill.md).
5. Keep `OCTO_ARMS_APPROVE_SECRET` separate and private. Open `http://127.0.0.1:3333/review` yourself to inspect a pending request. Enter its ID and your review secret, read the proposed action, then approve or deny it. Check the outcome with `approval_status`.

The client supplies the language model. Octo-Arms handles storage, retrieval, symbolic program synthesis and execution. It cannot read old chats automatically. A cloud client cannot reach your laptop's loopback address. Keep the server private unless you have deliberately arranged authenticated network access and HTTPS.

## Teach a checklist

Use `recipe_preview` with this JSON as the tool arguments.

```json
{
  "examples": [
    {"input": "Servo\nBattery\nServo", "output": "- [ ] Servo\n- [ ] Battery"}
  ]
}
```

Two rules fit. Should a space change whether two parts count as duplicates? The returned `question` offers a list that distinguishes the rules. Pick the result with one motor. Call `recipe_propose` with both examples and a name.

```json
{
  "name": "pack_list",
  "examples": [
    {"input": "Servo\nBattery\nServo", "output": "- [ ] Servo\n- [ ] Battery"},
    {"input": "  Motor \nMotor\nwire", "output": "- [ ] Motor\n- [ ] wire"}
  ]
}
```

The proposal is pending. Review the exact steps `trim → unique → checklist`. After approval, refresh `tools/list`, then call `arm_pack_list` with `{"text":"  Wheel \nCable\nWheel"}`. The result is a checklist with one Wheel and one Cable. Use `recipe_remove` with `{"name":"pack_list"}` to request removal.

Recipes can trim and drop blank lines, change case, remove duplicates, sort and format lines, in that order. The solver accepts one to four examples. It refuses to install ambiguous, unmatched or identity rules. Only the name, version and steps persist. Use synthetic examples because the reviewer sees the first example. Each server supports up to 32 installed recipes. See [how to reproduce the evaluation](docs/review.md#two-experiments).

## Tool map and permissions

| Module | Tools | Boundary |
| --- | --- | --- |
| `memory` | `memory_search`, `memory_recall`, `memory_get`, `memory_save`, `memory_link`, `memory_update`, `memory_delete` | Authenticated clients can read and change notes immediately. Ask before saving or deleting. |
| `recipes` | `recipe_preview`, `recipe_propose`, `recipe_remove` | Preview is read-only. Installation and removal require approval. |
| `approval` | `approval_status` | Reports a request's state. A receipt cannot authorize it. |
| `host`, `diagnose` | `host_status`, `diagnose_error`, `diagnose_log` | Read-only. Restrict log directories and treat output as sensitive. |
| `webhook` | `webhook_targets`, `webhook_send` | Choose a configured destination by name. Sending requires approval. |
| `toolbox` | `toolbox_status`, `toolbox_update`, `toolbox_rollback` | Changes to the local tool installation require approval. |
| `selfdev` | `feature_list`, `feature_propose`, `feature_remove` | Changes require review. Installing JavaScript also requires trusted mode. |

## Approval gate

A gated tool returns `NOT EXECUTED` and an ID. The request expires after ten minutes by default. A GET can open a form. A decision needs an authenticated review flow and an explicit POST. A restart discards pending requests. Do not retry an uncertain action without checking its outcome first.

Optional Discord, Telegram or default webhook notifications send the tool name, ID and, when configured, a credential-free review link. They can leave your machine as soon as a request is made. An approved `webhook_send` separately sends the reviewed payload. Set `OCTO_ARMS_PUBLIC_URL` to the exact HTTPS origin for remote browser review. Review the server address before entering a secret.

## Moving from v0.3

- Back up private data and inspect existing `arms/*.js` files before starting. Local modules still load with server privileges. New JavaScript proposals are disabled by default. The earlier pre-approval execution step has been removed. [Trusted JavaScript and rollback](docs/proposals.md) explains the opt-in and its risks.
- The shared `/mcp/demo` route and one-click decision links have been retired. Use the disposable demo or playground. Use bearer authentication for the private server. A legacy secret-in-path route remains for compatibility and can leak into access logs.
- Use one process per graph on persistent storage. Memory lives in `data/memory.json` and recipes in `data/recipes/`. Secret detection and redaction are best effort. Your assistant can receive sensitive excerpts. Keep secrets out of memory and protect backups.
- Optional Redis storage sends readable graph data off the machine. Only signed, explicitly enabled JavaScript records can restore remotely. Unsigned legacy records are ignored. Recipes stay local. Read [persistence and recovery](docs/persistence.md) before changing hosts.

## Verify the claims

```sh
npm test
npm run benchmark
npm run benchmark:recipes
```

On [16 hand-labeled questions](docs/recall.md), linked recall put the target note in the first three results 15 times. Plain search did so 10 times. Search won on a prefix query. The recipe experiment checks a known finite language. Neither experiment estimates performance on real users. See the [review, limitations and handoff](docs/review.md) and [candidate BUILD 4 ALL copy](docs/build4all.md).

## Original demo

[![Watch Ömer's original 2:31 demo on YouTube](docs/demo-video.png)](https://www.youtube.com/watch?v=qg_yiBKN1Tk)

Ömer's original video shows the earlier live proposal flow. The preview changes that flow. The original recording uses Kokoro narration and “Familiar Roads” by [Tanner Helland](https://github.com/tannerhelland/free-music), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Credits

Ömer (oomer583) created Octo-Arms and its original demo with acknowledged help from Claude Code. GamerzArtist set the brief for this preview and gave demo feedback. OpenAI Codex implemented the proposed code, tests, documentation, playground and candidate film, including the original score. See [production credits](docs/build4all.md#credits-and-existing-work) and the [MIT license](LICENSE).
