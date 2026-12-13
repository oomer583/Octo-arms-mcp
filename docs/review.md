# Reviewer's guide to the v0.4 preview

[Draft PR](https://github.com/oomer583/Octo-arms-mcp/pull/15) · [Playground](https://octo-arms.gamerzartist.chatgpt.site/#lab) · [Film](https://octo-arms.gamerzartist.chatgpt.site/#film) · [Devpost draft and attribution](build4all.md)

## Reproduce the walkthrough

In an isolated checkout of `feat/build4all-proof` with Node 24, run these commands. No dependency installation, external model, external messaging account or hosted database is needed.

```sh
npm test
npm run demo
node scripts/demo.js --json
npm run benchmark
npm run benchmark:recipes
```

The original baseline passed its 83 tests. This preview passed 119 tests with no failures or skips on Linux in four separate runs using Node 18.20.8, 20.20.2, 22.24.0 and 24.24.0. The suite changed with the design. In particular, tests for the earlier JavaScript execution environment were replaced by tests for review, staging and rollback. These totals measure passing cases, not line coverage.

`scripts/demo.js` launches a temporary HTTP MCP server using two independent random credentials and only three modules. It exercises protocol initialization, graph writes, two restarts, the actual reviewer API and rediscovery. `scripts/session.js` formats the same run for the recorded terminal. Denial leaves all 11 tools unchanged. Approval makes a twelfth tool visible, and a separately approved removal restores the original list. The client and reviewer are both scripted. No messaging service, human click or model inference is simulated as live footage.

## Two experiments

**Can the assistant find the right source?** [The benchmark](recall.md) defines 16 school notes, 16 hand-labeled queries and two unrelated controls. A hit means a particular ID appears among the first three, even if it ranks third. Plain search produced 10 hits, opening its first result produced 12, weighted retrieval alone produced 12 and one-hop expansion produced 15. All four methods returned no results for both controls. The prefix `tran` still works better with search. The graph is small, curated and intentionally linked. This measures retrieval, not answer correctness.

**Can the learner recover a known transformation?** [An independent evaluator](../scripts/benchmark-recipes.js) enumerates 2 trimming choices × 3 case choices × 2 duplicate choices × 2 ordering choices × 4 output formats. For each of those 96 targets it supplies the correct output for the same first list, then answers the solver's question with the reference rule. All 96 targets were identified after two examples in this experiment. Three held-out texts per target gave 288 matching outputs out of 288. They exercise spaces, repeated text, line endings, case, accents, multiple scripts and numeric-looking strings. One target is the identity, which cannot be installed.

This is a finite-language regression check with an ideal respondent. A real user can choose the wrong answer, and any finite set of examples can conceal an intent outside the language. A unique match does not prove it was what the person meant. The reviewer sees the steps and an example before installation. Inconsistent, out-of-language, ambiguous and empty proposals are covered in [recipe tests](../test/recipes.test.js).

## Why these choices

- The [MCP reference memory server](https://github.com/modelcontextprotocol/servers/tree/main/src/memory) exposes graph operations. Here, the task is to give a client a small, citable evidence set in one result. The source edge explains why a decision with no shared words appeared.
- [Mem0's graph memory](https://docs.mem0.ai/platform/features/graph-memory) describes graph relationships alongside semantic search. For small personal graphs this branch keeps links explicit and scores words locally. The tradeoff is missed synonyms and a scan per request.
- [Microsoft PROSE](https://www.microsoft.com/en-us/research/project/prose-framework/) provides a precedent for programming by example. Octo-Arms uses an independently implemented, small language. It chooses an input that separates the remaining possibilities and routes installation through the existing human gate.
- The [MCP tools specification](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) informs discovery and explicit user control. This implementation serves a stateless HTTP subset. Clients should refresh their tool list after a change. There is no claim of universal client compatibility.

## Audit and maintenance map

| Area | Change and evidence | Remaining decision for the operator |
| --- | --- | --- |
| Approval | [Gate](../lib/gate.js) reserves each action before running it. [Review tests](../test/review.test.js) exercise the private form, authentication, expiry and repeated decisions. Notifications contain no decision credentials. | Keep the second secret off the model's host where possible. Decide whether notification metadata may leave the machine. Pending requests are volatile. |
| New tools | [Recipes](../lib/recipes.js) store a canonical JSON record. [Staging tests](../test/staging.test.js) check reviewed source identity, denial, failure and rollback. | Keep new JavaScript disabled unless a qualified reviewer trusts every module. An installed module can run at import time with full process permissions. |
| Storage | [Memory](../arms/memory.js) serializes writes, verifies IDs and graph structure, then publishes private files by rename. A stale counter blocks writes before the backup changes. [Recovery tests](../test/memory_persistence.test.js) use a loopback store. | One writer per data directory. Preserve a damaged graph before repair. Inspect legacy data if validation rejects it. The daily backup is best effort. |
| Remote state | [Recovery notes](persistence.md) cover bounded graph writes, cold-start validation, failed-restore handling and signed JavaScript. | A late crash can lose a pending sync. The provider can read memory. A valid old signature cannot establish freshness. Back up recipes locally. |
| Discovery and protocol | [Server](../server.js) validates tool shape and duplicate names before switching the registry. [Smoke tests](../test/smoke.test.js) cover authenticated requests, tool calls and malformed inputs. | Clients with a cached registry may need reconnecting. Existing secret-in-path clients should switch to bearer headers to avoid URL logs. |
| Usability | The [browser playground](https://octo-arms.gamerzartist.chatgpt.site/) offers keyboard controls, reduced motion, a pause button, English captions and a local-only example. | The playground uses sample data. It does not connect to anyone's private server. Test with real users and assistive technology before making accessibility claims. |

## Before switching a deployment

1. Save a private backup of settings, graph, recipes, modules and any remote data. Pin the current working revision. Test in a fresh directory with synthetic notes and a temporary configuration. Never copy live credentials into tests.
2. Compare the [new approval flow](proposals.md) with the original. Update any notification automation that expects decision URLs. The public proposal endpoint is retired. Decide whether the local demo and browser playground cover your audience.
3. Keep the service behind a trusted boundary. The MCP key grants immediate memory changes. A hosted shared instance is inappropriate for personal notes. Use the minimum required modules and separately control filesystem access.
4. Verify `tools/list`, a rejection, an approved change and recovery on the intended host. If reverting, stop the preview and restore the previous release and its own private backup into a separate directory. Reconcile any newer notes before switching. Keep old and new remote namespaces separate.

Tests cover local HTTP, mocked outbound responses and a loopback Redis stand-in. They do not validate a production Render deployment, live Upstash, Discord, Telegram, a real download and installation of Deno, or a hosted assistant. No production system was exercised. This is an engineering review and regression suite, not a security certification.
