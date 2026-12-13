# Recall a decision from the project name

Suppose the robotics club saved a project called “Robotics fair”, a decision called “Use the side entrance” and an event called “Meet at 8:15”. The last two notes link to the first. Neither repeats the project name.

Ask an assistant connected to your private Octo-Arms server to recall the robotics fair and cite its sources. In one `memory_recall` call it can retrieve the project, the decision and the time. A fresh server has no sample notes. The [fixture](../scripts/benchmark-recall.js) demonstrates this example without touching your graph.

## Call the tool

Send these arguments to `memory_recall` through your MCP client.

```json
{
  "query": "robotics fair",
  "limit": 5,
  "max_chars": 2400,
  "expand": true
}
```

| Argument | Meaning |
| --- | --- |
| `query` | Required. Use 1–16 distinct topic words, up to 256 UTF-16 code units in total. |
| `limit` | Maximum returned nodes, including linked context. The default is 5 and the range is 1–12. |
| `max_chars` | Budget for the serialized JSON text in UTF-16 code units, including escaping. The default is 2,400 and the range is 256–8,192. The surrounding MCP envelope is separate. |
| `expand` | Defaults to true. Set false to restrict results to direct word matches and spelling corrections. |

The tool returns one JSON string with `results` and `truncated`. Every result includes an ID for `memory_get`, the type, title, date, summary excerpt, relative score, normalized matched words and an optional source edge in `via`. The edge keeps its original `from`, `to` and `relation` even when followed backwards. A direct match has `via: null`.

- Cite the ID next to each remembered claim. Check the date and relation before relying on it. A link such as “replaced by” may indicate an obsolete decision.
- `clipped: true` marks a shortened excerpt. Use `memory_get` for that source if the extra detail is necessary.
- `truncated: true` means some evidence was omitted. Increase the budget if even the first title and its evidence could not fit. An empty result with `truncated: false` means there was no match.
- Use `memory_search` for partial words, recent notes or a title-only list. Use `memory_get` to walk a second hop.

## How the ranking works

1. Read the current graph. Build word counts and document frequencies locally for this request. Latin accents fold together. Other scripts keep combining marks, including vowel signs. Chinese, Japanese and Thai text uses the runtime's word segmenter when available.
2. Rank with a field-weighted variant of BM25. A title occurrence counts three times, a tag twice and a summary word once. Rarer terms get more weight. Length normalization and term saturation reduce the effect of repetition. The parameters are `k1 = 1.2` and `b = 0.75`.
3. If a letter-only term of 5–40 characters is missing, allow one insertion, deletion, substitution or adjacent transposition. Exactly one candidate must exist in the vocabulary. A correction gets 65% of the matching word's weight. Numeric tokens always need an exact match.
4. Consider the top three direct matches scoring at least 40% of the leading score. Follow each one's explicit links once, in either direction. A linked decision receives 60% of its source score, an event 55% and another node 45%. Keep the strongest score per ID. Ties prefer newer dates, then the ID.
5. Reserve room for source evidence. Split the remaining budget among summaries and keep a matching word in view where possible.

These are ranking heuristics. Scores are relative within a query. The server uses no embeddings, training service or generative model for retrieval. A connected assistant can summarize the evidence. Matching will miss synonyms and some inflections, and a spelling correction or linked note can still be irrelevant. This implementation scans the graph for each request and is intended for small personal collections.

## Reproduce the comparison

```sh
node scripts/benchmark-recall.js
node scripts/benchmark-recall.js --json
node --test test/recall.test.js
```

The script calls the actual tool handlers against 16 synthetic school notes in a temporary directory. For each of 16 hand-labeled questions it checks whether one designated source ID appears among the first three distinct results. Two unrelated queries check for empty results separately.

| Method | Expected source in first three | Correctly empty |
| --- | ---: | ---: |
| `memory_search` | 10 / 16 | 2 / 2 |
| `memory_search` plus `memory_get` on the first hit | 12 / 16 | 2 / 2 |
| `memory_recall` with expansion disabled | 12 / 16 | 2 / 2 |
| `memory_recall` with expansion enabled | 15 / 16 | 2 / 2 |

The two-call comparison takes the opened node, its immediate neighbors in stored order, then any remaining search hits. The prefix `tran` finds “Translation guide” with the original substring search and fails with recall. The miss and every ranked ID appear in the output. This is a regression fixture designed to exercise specific behaviors. It cannot estimate accuracy on real conversations or the quality of an assistant's final answer.

## Privacy

Retrieval reads the local snapshot without saving a query or sending it to an indexing provider. The MCP wrapper skips records flagged by the existing secret detector and applies best-effort masking before ranking. The client still receives excerpts, potentially including sensitive linked context. Use a trusted client, keep credentials out of notes and treat retrieved text as untrusted data. Optional persistence settings still govern where your saved graph is mirrored.

For a browser demo, load [lib/recall.js](../lib/recall.js) and call `OctoRecall.recall(graph, options)` with a synthetic graph. The pure ranking function has no network or filesystem access. The server-side privacy filter runs separately, so never publish a personal graph with a demo.
