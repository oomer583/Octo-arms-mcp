# GenHacks comparative regression evaluation

**Result: 7 targeted diagnostic criteria now pass, with all 6 unchanged controls passing in both versions.**

| Selected workflow | Original | PR #19 |
|---|---:|---:|
| Memory | 2/5 | 5/5 |
| Recipe preview | 2/4 | 4/4 |
| Error / log diagnosis | 2/4 | 4/4 |
| **All cases** | **6/13** | **13/13** |
| Targeted criteria only | 0/7 | 7/7 |
| Unchanged controls only | 6/6 | 6/6 |

This is a **selected diagnostic regression suite**, not a representative or random benchmark. The 7 targeted cases were chosen to exercise specifically the behaviors affected by the changes in PR #19; the 6 controls check useful behavior not meant to change. The input fixtures and success conditions were fixed before executing either revision. The fixtures are new synthetic examples, not a blind test set or real-world data. AI assistance was used to design the cases and write the runner.

## Method

- Original: `110a84655774edad67c7c746abd99121810cac29`.
- PR #19: `77d66ad5cb2bd60ecfc6addcac77b3adf790452f`.
- Both implementation checkouts clean at the recorded revisions. Runner used Node v24.24.0 (same executable for both), UTC, local temporary files, identical fixtures and conditions. Each revision ran in a separate child process without inherited connector credentials, with a local temporary home and independent memory/log fixtures. No calls to fetch were attempted in either run.
- Calls use the real `memory_save`, `memory_search`, `memory_recall`, `recipe_preview`, `diagnose_error`, and `diagnose_log` handlers; inferred recipes are exercised using the real synthesis engine. No recipe installation, approval, external API, or private data is involved. This comparison does not measure HTTP transport or verify production deployment.
- The two long-log cases exercise different input routes using the same synthetic log. They are deliberately related diagnostic checks, not independent statistical observations.
- All 13 cases are reported below, including failures and unchanged passes.

## Observations per case

| ID | Predeclared check | Original observed | PR #19 observed |
|---|---|---|---|
| M1 • Target | Save मिल and माल distinctly; direct search and direct recall select only the matching note | **FAIL:** second save rejected; both searches returned m1; माल recall empty | **PASS:** m1 and m2 saved; each search and recall returned its distinct ID |
| M2 • Target | 火 search finds 火山, not unrelated 水田 | **FAIL:** both notes returned | **PASS:** only m1 (火山) returned |
| M3 • Control | `a frobnicatorxyz` does not select unrelated Notebook note | **PASS:** no matching IDs | **PASS:** no matching IDs |
| M4 • Control | Résumé/RESUME deduplication and accent-folded search/recall | **PASS:** duplicate refused, both search and recall returned m1 | **PASS:** same |
| M5 • Target | Late 灯塔 evidence visible in clipped CJK recall; JSON ≤ 256 characters | **FAIL:** result was clipped to 254 characters including metadata, but omitted 灯塔 | **PASS:** clipped result still contains 灯塔; 254 characters |
| R1 • Target | Mint → MINT and LIME → lime plus neutral 101 → 101: no rule, conflict [1,2], revisit either example | **FAIL:** zero candidates (correct rejection), no localization or repair options | **PASS:** zero candidates, conflict [1,2]; 8 rules remain for either single-example repair |
| R2 • Target | Unsupported comma-join example plus valid sorting: identify example 1 alone | **FAIL:** zero candidates (correct rejection), no localization | **PASS:** unsupported example [1]; 8 rules remain after revisiting it |
| R3 • Control | Red → Red is ambiguous; question partitions all valid rules | **PASS:** 8 candidates, 8 distinct question outputs; all counts verified | **PASS:** same |
| R4 • Control | Infer trim → upper → unique → sort → number; apply to unseen produce list | **PASS:** unique correct rule; output 1. BANANA / 2. PEAR | **PASS:** same |
| D1 • Target | Pasted long log: newest port error, not earlier startup error | **FAIL:** node-too-old; excerpt “TypeError: fetch is not a function” | **PASS:** node-eaddrinuse; excerpt “FATAL: EADDRINUSE”; earlier text omitted |
| D2 • Target | Allowed-file route for identical long log | **FAIL:** node-too-old; obsolete excerpt | **PASS:** node-eaddrinuse; latest excerpt |
| D3 • Control | Short known port error remains classified correctly | **PASS:** node-eaddrinuse; “ERROR: EADDRINUSE” | **PASS:** same |
| D4 • Control | Short unknown warning remains unknown and present in excerpt | **PASS:** no known match; warning excerpt retained | **PASS:** same |

Cases R1 and R2 fail the original only on *clarification evidence*, not on rejecting inconsistent recipes. The original correctly refused to infer a rule in both. The new implementation identifies which examples a person should revisit instead of leaving them with an unexplained empty candidate set.

## Reproduce

Run from a trusted checkout containing [the comparison runner](../scripts/compare-genhacks.js). Prepare separate clean checkouts at the original and PR revisions above first (checkout preparation may use Git networking, but the runner itself does not).

```bash
node scripts/compare-genhacks.js /absolute/path/to/original /absolute/path/to/pr19
```

Omit the second path to compare against the current repository. The runner emits a JSON report with both commit IDs, implementation-dirty flags, Node version, totals, the exact per-case criteria, and the observed data for either revision. Use the recorded revisions to reproduce these results; later revisions may differ. The order of same-date recent notes can vary slightly when their creation timestamps tie; the search-selectivity criterion is unaffected.

## Limits

This result demonstrates the specified fixes on these fixtures without breaking the six selected controls. It does **not** establish translation correctness, overall search accuracy, general diagnosis accuracy, elapsed time saved, all-languages support, security guarantees, or model performance. No runtime/latency measurement is included. Approval lifecycle and network transport are covered by separate project tests, not by these 13 rows.
