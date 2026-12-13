# Octo-Arms for BUILD 4 ALL

**Candidate copy for Ömer's review.** This describes the [v0.4 proposal](https://github.com/oomer583/Octo-arms-mcp/pull/15). The published entry and original video remain separate. Use only the claims and credits that match the revision actually presented.

## Elevator pitch

Ask your AI assistant where the robotics club agreed to meet. Get the original decision back. Then teach it to turn a messy parts list into a checklist by showing it two examples.

## Inspiration

Tomorrow is the robotics fair. A student remembers the project name. The meeting time is buried in one conversation, the accessible entrance in another. A fresh chat should be able to recover the plan, show where it came from and help pack the kit.

That last step raises a harder question. If an assistant can add its own tools, how do you check that it learned the right thing before giving it a new ability?

## What it does

Octo-Arms is a personal MCP server. It gives an assistant a small graph of saved notes and a set of tools. In the preview, a search for “robotics fair” can recover “Use the side entrance” and “Meet at 8:15” because each note links to the project. The assistant can cite the note IDs. The user chooses what to save.

To teach a packing list, show it Servo, Battery, Servo and a two-item checklist. Two explanations still fit. Should a motor with an extra space count as a different part? Octo-Arms finds an example that separates those explanations. Choose one motor and the remaining rule trims whitespace, removes duplicates and formats the checklist.

The server presents the steps for private review. Declining leaves the tool list alone. Approving installs a small JSON recipe. A new list with a repeated wheel tests whether the rule carries over. The tool survives a restart and can be removed.

## How it works

The connected assistant supplies the language model. The new learning component uses symbolic program synthesis. It searches 96 ordered combinations of line operations, eliminates inconsistent rules and chooses a follow-up input that splits the remaining predictions. A recipe cannot issue network requests or run arbitrary JavaScript.

Memory retrieval combines field-weighted BM25, conservative spelling correction and a single graph hop. The reply includes excerpts, source IDs and links under a size budget. Both algorithms run locally in JavaScript. The server uses Node.js, JSON-RPC over HTTP and the Model Context Protocol with zero runtime npm dependencies.

## What was hard

One example can make a wrong rule look perfect. Asking about a carefully selected input makes the uncertainty visible. Human review needed similar care. A notification should help someone find a request without handing a messaging service the ability to authorize it. The preview separates the client's key from the reviewer's key and requires an explicit decision.

## What we could verify

The recorded test uses real local HTTP calls, a scripted client and a separate scripted reviewer. It shows 11 tools before denial, 11 after denial and 12 after approval. In a small, hand-labeled retrieval experiment, the relevant source appeared in the first three results for 15 of 16 questions, compared with 10 for plain search. One prefix query still favored plain search.

With a reference program answering one follow-up for each of 96 known rules, the solver identified each rule and matched 288 held-out outputs. This checks the supported language with an ideal respondent. A real group of students may express a rule differently. [Reproduce both experiments](review.md#two-experiments).

## Limits and next steps

Users must save and link notes. The ranking can miss synonyms and the grammar handles line transformations only. The server serves one trusted workspace. A connected assistant can read its notes, and approved JavaScript runs with server privileges. New JavaScript installation is disabled by default. The next step is to test with consenting clubs, measure how often the follow-up question helps and collect cases where the right decision was missing.

## Credits and existing work

- **Ömer (oomer583)** created and maintains Octo-Arms. The [initial release](https://github.com/oomer583/Octo-arms-mcp/commit/0662d30) on December 4 predates the event. It already contained the MCP foundation, persistent graph and original tools. During the event Ömer directed additions including [feature proposals](https://github.com/oomer583/Octo-arms-mcp/commit/dc9fbb0), hot loading, notifications, setup and the original demo. Ömer credits Anthropic Claude Code for coding assistance under his direction and review.
- **GamerzArtist (Devpost gamerzartist-org)** initiated this proposed extension, set priorities for practical use, testing, presentation and attribution, and gave feedback on the earlier video.
- **AI assistance** — OpenAI Codex implemented this branch's retrieval, synthesis, approval and persistence changes, evaluation, tests, documentation, public playground, recorded walkthrough, animation and original synthesized score under GamerzArtist's brief. Kokoro-82M supplied synthetic narration. No new language model was trained.
- **Resources** — Node.js, MCP, the MIT-licensed Octo-Arms base, GSAP, Lucide, WebGL, FFmpeg, @napi-rs/canvas, NumPy, SciPy, Kokoro ONNX, DM Mono, Space Grotesk and Manrope. See [site credits](https://octo-arms.gamerzartist.chatgpt.site/credits.txt), the film source README and [technical references](review.md#why-these-choices). The original video's separate music credit is in the [README](../README.md#original-demo).

## Owner checklist

- [Rules](https://build4all.devpost.com/rules) and [event dates](https://build4all.devpost.com/) require attention to pre-existing work. The event ran December 5–12. Confirm with the organizers whether this extension qualifies, retain the December 4 disclosure and identify the actual contributions. Team membership alone does not establish eligibility.
- Verify that the listed students contributed, meet the entry requirements and appear on only one submission. Keep the existing team entry. Update its description only with the owner's agreement. Avoid implying that this branch is already deployed on the original live server.
- Compare the [original video](https://www.youtube.com/watch?v=qg_yiBKN1Tk) with the [2:30 candidate](https://octo-arms.gamerzartist.chatgpt.site/#film). The candidate opens with a minute of animation. The remaining 90 seconds include a retimed terminal recording of `npm run session` with fictional club data. The player is public. If using the candidate, verify the chosen video host embeds correctly on Devpost.
- [Playground](https://octo-arms.gamerzartist.chatgpt.site/#lab) · [MP4](https://octo-arms.gamerzartist.chatgpt.site/film.mp4) · [Cover](https://octo-arms.gamerzartist.chatgpt.site/cover.jpg) · [Captions](https://octo-arms.gamerzartist.chatgpt.site/film.vtt) · [Editable production](https://octo-arms.gamerzartist.chatgpt.site/Octo-Arms-Studio.zip) · [Branch](https://github.com/oomer583/Octo-arms-mcp/tree/feat/build4all-proof)
