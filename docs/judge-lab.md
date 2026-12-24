# Judge lab: a new arm, on your terms

A developer is preparing the fictional **Aurora mobile release**. They have a saved decision about release checklists but no tool that implements it. See what Octo-Arms remembers, what it cannot infer, and what it will only do after a human chooses.

## Try it yourself

From the repository root, with Node.js 18.15 or newer:

```sh
node scripts/judge-lab.js
```

No dependencies to install, account to create, or external service to contact. Keep this local terminal open. The lab starts an isolated child server on a free loopback port and uses the actual MCP HTTP protocol, including tool discovery and calls. It creates fresh synthetic credentials and a temporary directory, ignores your existing configuration and enables the opt-in confirmation mode for this lab only.

1. **Remember:** a search for Aurora returns the saved project *and* the handoff decision, with the explicit relation explaining why it appears.
2. **Clarify:** a checkbox example and numbered-list example contradict each other. The preview identifies the two examples rather than choosing an arbitrary rule. The scripted fictional operator supplies a more informative example; only one safe recipe matches.
3. **Deny:** open the temporary review URL printed in your terminal. Read the real action review and choose **Deny**. The lab checks that the receipt is denied, the arm is not discoverable and no recipe file exists.
4. **Approve:** a new request has a different receipt. Open its review URL and choose **Approve** if you want to continue. The now-discoverable arm runs a new release checklist, not the examples it learned from.
5. **Restart:** the lab actually stops and restarts the server using the same temporary data. It checks that the installed arm still runs and the linked decision is still recalled.

If you decline at step 4, choose a different decision, or press Ctrl+C, the lab stops rather than overriding your choice. Review receipts expire after ten minutes. The temporary directory is removed on normal completion, handled interruption or failure. Never expose a review URL beyond your own machine; it includes the synthetic local review credential. This is not the hosted/public demo.

### Repeatable check (including non-interactive CI)

```sh
node scripts/judge-lab.js --self-test
```

This explicitly performs a **simulated operator interaction**, not a claim that a human has approved. It submits the same form as the browser against the actual approval route. It checks read-only GET, rejection of HEAD and a wrong form nonce, a successful single decision, refusal of a repeated form submission, and post-restart tool discovery. No credential URLs are printed in self-test mode. The run fails nonzero if a check fails.

The successful lab ends with:

```
- [ ] Upload artifact
- [ ] Check release
...
PASS: linked decision → conflict → denial → confirmed approval → unseen run → restart.
```

The checklist is plain text. No arbitrary code is generated; no real release takes place.

## What this proves, and what it doesn't

This verifies the production memory, recipe, approval, HTTP and disk-loader paths in a clean **local** environment using synthetic data. The caller is a deterministic test script, not a live model; model quality is not measured. The lab activates only the three required arms and disables configured remote storage and notification channels. The server binds to loopback; the test controller uses only local HTTP and monitors attempts to use the fetch API from the child. This is not a substitute for an OS sandbox or a complete network/security audit, nor does it cover hosted deployment, real push delivery or multi-process concurrency. The public demo route and existing production approval configuration are unchanged. The test destroys its synthetic data after the run; production approval receipts are not asserted to survive restart.

The original Octo-Arms project already had graph memory, bounded recipe inference, and human approval. The new lab provides an end-to-end reproducible proof of those systems working together, including the numbered conflict diagnosis and optional click-to-confirm review enhancements. Developed with OpenAI AI coding assistance.

## Actual review capture

The opt-in confirmation screen is a human-only authenticated surface, not a new public demo. Baseline PR #19 showed a plain-text review. Below are actual local Chromium captures of the same synthetic recipe request before and after this change (request IDs/timestamps differ per run):

| Before | After |
| --- | --- |
| [Plain-text review, 390px](review-evidence/before-phone.png) | [Human decision sheet, 390px](review-evidence/after-phone.png) |

[Desktop review](review-evidence/after-desktop.png) · [Denied receipt](review-evidence/after-denied.png) · [Completed receipt](review-evidence/after-approved.png)

The final browser check used headless Chromium 158 at widths 320, 390 and 1366 CSS pixels. The view had no horizontal overflow; both decision controls were at least 48px high. Expanding exact request data worked at all three widths. Opening the `/yes` review shortcut did not settle the request; real browser clicks denied one proposal, approved a fresh one, and the installed tool returned the expected unseen checklist. A physical mobile device, real notification clients and a screen reader were not tested. The screenshots contain synthetic data and no approval URL.
