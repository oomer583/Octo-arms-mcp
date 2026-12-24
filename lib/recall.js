'use strict';

// Shared by the local MCP tool and the in-browser example. No I/O or global index.
(function () {
  const segmenter = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('und', { granularity: 'word' }) : null;

  // Latin accents fold for search; vowel signs in Indic scripts carry meaning.
  // Use exactly the same fold for title identity, search and ranked recall.
  function fold(text) {
    return String(text || '').normalize('NFKC').toLowerCase().normalize('NFD')
      .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC')
      .replace(/ı/g, 'i').replace(/ə/g, 'e').replace(/ß/g, 'ss');
  }

  // Offsets refer to the input string, never to a normalized copy of it.
  function* wordSpans(text) {
    for (const m of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)) {
      if (segmenter && /[\p{Script=Han}\p{Script=Thai}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(m[0])) {
        for (const part of segmenter.segment(m[0])) {
          if (part.isWordLike) yield { word: part.segment, index: m.index + part.index };
        }
      } else yield { word: m[0], index: m.index };
    }
  }

  function words(text) {
    return Array.from(wordSpans(fold(text)), part => part.word);
  }

  // One missing, extra, substituted or transposed letter. Never guess a number.
  function near(a, b) {
    const x = [...a], y = [...b];
    if (Math.abs(x.length - y.length) > 1) return false;
    let i = 0;
    while (i < x.length && x[i] === y[i]) i++;
    const tail = (s, skip) => s.slice(i + skip).join('');
    if (x.length !== y.length) return tail(x, x.length > y.length ? 1 : 0) === tail(y, y.length > x.length ? 1 : 0);
    return tail(x, 1) === tail(y, 1) ||
      (x[i] === y[i + 1] && x[i + 1] === y[i] && tail(x, 2) === tail(y, 2));
  }

  // Correct only a missing term with exactly one plausible word in this graph.
  function resolveTerm(term, df) {
    if (df.has(term)) return term;
    if (!/^\p{L}{5,40}$/u.test(term)) return null;
    let candidate = null;
    for (const word of df.keys()) {
      if (!/^\p{L}{4,41}$/u.test(word) || !near(term, word)) continue;
      if (candidate) return null;
      candidate = word;
    }
    return candidate;
  }

  function rank(nodes, terms) {
    const df = new Map();
    let totalLength = 0;
    const docs = nodes.map(node => {
      const tf = new Map();
      let length = 0;
      for (const [field, weight] of [[node.title, 3], [(node.tags || []).join(' '), 2], [node.summary, 1]]) {
        for (const w of words(field)) {
          tf.set(w, (tf.get(w) || 0) + weight);
          length++;
        }
      }
      for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1);
      totalLength += length;
      return { node, tf, length };
    });
    const avg = totalLength / docs.length || 1;
    const weights = new Map();
    for (const t of terms) {
      const word = resolveTerm(t, df);
      if (!word) continue;
      const idf = Math.log1p((docs.length - df.get(word) + 0.5) / (df.get(word) + 0.5));
      weights.set(word, Math.max(weights.get(word) || 0, idf * (word === t ? 1 : 0.65)));
    }
    const hits = new Map();
    for (const { node, tf, length } of docs) {
      const matches = [];
      let score = 0;
      // BM25 with k1 = 1.2, b = 0.75 and field-weighted term frequencies.
      for (const [word, weight] of weights) {
        const f = tf.get(word);
        if (!f) continue;
        matches.push(word);
        score += weight * 2.2 * f / (f + 1.2 * (0.25 + 0.75 * length / avg));
      }
      if (matches.length) hits.set(node.id, { node, score, matches, via: null });
    }
    return hits;
  }

  const compare = (a, b) => b.score - a.score ||
    String(b.node.date || '').localeCompare(String(a.node.date || '')) ||
    (a.node.id < b.node.id ? -1 : a.node.id > b.node.id ? 1 : 0);

  function expandLinks(graph, hits) {
    // Freeze seeds before walking edges. A cycle can never add a second hop.
    const top = Array.from(hits.values()).sort(compare).slice(0, 3);
    const seeds = new Map(top.filter(h => h.score >= 0.4 * top[0].score).map(h => [h.node.id, h]));
    for (const { from, to, relation } of graph.links || []) {
      const anchor = seeds.get(from) || seeds.get(to);
      if (!anchor) continue;
      const id = anchor.node.id === from ? to : from;
      const node = Object.hasOwn(graph.nodes, id) && graph.nodes[id];
      if (!node || seeds.has(id)) continue;
      const score = anchor.score * (node.type === 'decision' ? 0.6 : node.type === 'event' ? 0.55 : 0.45);
      const prior = hits.get(id);
      if (prior && prior.score >= score) continue;
      hits.set(id, { node, score, matches: prior?.matches || [], via: { from, to, relation } });
    }
  }

  const cost = s => JSON.stringify(s).length - 2; // escaped string contents only

  function excerpt(text, allowance, matches) {
    if (cost(text) <= allowance) return text;
    // Prefer the first matching word, even if it occurs at the end of a long note.
    let offset = 0;
    if (matches.length) {
      for (const { word, index } of wordSpans(text)) {
        if (words(word).some(w => matches.includes(w))) { offset = index; break; }
      }
    }
    const chars = [...text];
    const center = [...text.slice(0, offset)].length;
    let lo = 0, hi = Math.min(chars.length, allowance);
    let best = '';
    while (lo <= hi) {
      const n = Math.floor((lo + hi) / 2);
      const start = Math.max(0, Math.min(center - Math.floor(n / 3), chars.length - n));
      const snippet = (start ? '…' : '') + chars.slice(start, start + n).join('') + (start + n < chars.length ? '…' : '');
      if (cost(snippet) <= allowance) { best = snippet; lo = n + 1; }
      else hi = n - 1;
    }
    return best;
  }

  function fit(hits, limit, maxChars) {
    const results = [];
    let room = maxChars - JSON.stringify({ results, truncated: false }).length;
    const pending = [];
    // Reserve the exact serialized cost of IDs, evidence and a short excerpt per hit.
    let reserved = 0;
    for (const { node, score, matches, via } of hits.slice(0, limit)) {
      const { id, type, title, date = '', summary = '' } = node;
      const row = { id, type, title, date, score: +score.toFixed(6), matches, via, summary: '', clipped: false };
      const size = JSON.stringify(row).length + (results.length ? 1 : 0);
      const length = cost(summary);
      reserved += Math.min(64, length);
      if (room < size + (results.length ? reserved : 1)) break;
      room -= size;
      results.push(row);
      pending.push({ row, summary, length });
    }
    // Share space evenly after fitting the shorter summaries in full.
    pending.sort((a, b) => a.length - b.length).forEach(({ row, summary }, i) => {
      row.summary = excerpt(summary, Math.floor(room / (pending.length - i)), row.matches);
      row.clipped = row.summary !== summary;
      room -= cost(row.summary);
    });
    return { results, truncated: hits.length > results.length || results.some(r => r.clipped) };
  }

  function recall(graph, { query, limit = 5, max_chars = 2400, expand = true } = {}) {
    if (typeof query !== 'string' || query.length > 256) throw new Error('query must be a string of at most 256 characters');
    const terms = new Set(words(query));
    if (!terms.size || terms.size > 16) throw new Error('query needs 1 to 16 distinct words');
    if (!Number.isInteger(limit) || limit < 1 || limit > 12) throw new Error('limit must be an integer from 1 to 12');
    if (!Number.isInteger(max_chars) || max_chars < 256 || max_chars > 8192) throw new Error('max_chars must be an integer from 256 to 8192');
    if (typeof expand !== 'boolean') throw new Error('expand must be true or false');
    const hits = rank(Object.values(graph.nodes), terms);
    if (expand && hits.size) expandLinks(graph, hits);
    return fit(Array.from(hits.values()).sort(compare), limit, max_chars);
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { recall, fold };
  else globalThis.OctoRecall = { recall };
})();
