# A packing rule that earns its place

A workshop organiser asks: **“What did we decide about packing?”** Finding that decision should not silently install a tool. This walkthrough shows the difference between recalling an instruction, making a proposal, and letting a human decide.

## Run it

From the repository root, with Node.js 18.15 or newer:

```sh
node scripts/genhacks-proof.js
```

No install, account, server, internet, or real credentials required. The command uses a new temporary directory for each run; it removes the fixtures at the end. It does not read your service configuration or contact your live Octo-Arms instance.

| Beat | Try to answer this while watching | What the script actually checks |
| --- | --- | --- |
| **Recall** | Why did this note come back for “Lantern”? | The fictional project matches directly. The packing decision doesn't contain “Lantern”; a named link connects the two. Both IDs and the link direction are checked. Two Assamese labels, দিন (day) and দান (donation), also survive as distinct notes; asking for the donation finds only that note. |
| **Clarify** | Do spaces around names matter? | An example asks for checkboxes, a second asks for numbering. Both are independently possible. Together they fail. The preview identifies #1 and #2 as the conflict. It suggests which examples to revisit but does not drop either. The fixture corrects #2; its extra whitespace resolves the remaining ambiguity: trim → unique → checklist. |
| **Deny** | What did “proposed” change? | While pending, there's no installed tool. The fixture simulates a reviewer declining; the status becomes denied, and neither the recipe file nor the discovered tool exists. |
| **Approve** | Can it handle a list it never saw? | A **fresh** proposal is reviewed and allowed. The loader discovers the tool. The new input contains extra spaces, Windows line endings and duplicates; the tool must return exactly two checkbox lines. |

What appears at the end:

```text
- [ ] Lamp
- [ ] Fuse
PASS: distinct notes, linked evidence, diagnosed conflict, denial, approved reuse. No fetch calls.
```

This isn't a recording or a canned success message: each beat has assertions. A mismatch produces a non-zero exit code. The script disables configured mirrors and notification channels, blocks the fetch API, and checks that no fetch was attempted.

## Where the boundary is

The script calls the **same tool handlers used by MCP**, the real local graph, the recipe loader and the real approval gate; the harness acts as both the tool caller and the human reviewer. It does not start HTTP or prove that an external human reviewed anything. It does not test HTTP authentication, a model's judgement, push delivery, remote storage, or a hosted deployment. The live deployment uses its separate human approval channel. Nothing here changes the public demo endpoint.

The printed IDs and examples are synthetic. The workshop note is not executed. A recipe is inferred from concrete example pairs and installed only after a separate decision; it is not generated JavaScript.

## Attribution & scope

Ömer's Octo-Arms project and its earlier contributors already shipped graph recall, recipe inference and human approval by baseline [`110a846`](https://github.com/oomer583/Octo-arms-mcp/commit/110a84655774edad67c7c746abd99121810cac29). Two changes demonstrated here are new relative to that baseline: titles with different Indic vowel signs no longer collapse into one note, and incompatible recipe examples now receive a numbered diagnosis. This walkthrough's contribution is the reproducible cross-feature story and assertions above, **not** the invention of those three features. Developed with OpenAI AI coding assistance; the accompanying pull request identifies the other engineering changes separately. This document is not a claim of contest entry, eligibility or award.
