'use strict';
// Diagnostic regression comparison, not a representative performance benchmark.
// Usage: node scripts/compare-genhacks.js /path/to/original [/path/to/candidate]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const { isDeepStrictEqual: equal } = require('node:util');

const CURRENT = path.resolve(__dirname, '..');
const note = (title, summary, type = 'note') => ({ title, summary, type, date: '2026-11-12' });
const longLog = 'TypeError: fetch is not a function\n' +
  'ordinary event tick\n'.repeat(1400) + 'FATAL: EADDRINUSE\n';
const knownLog = 'Starting service\nERROR: EADDRINUSE\nStopped\n';
const unknownLog = 'Starting service\nWARNING: unusual synthetic condition\nStopped\n';
const uniqueRule = ['trim', 'upper', 'unique', 'sort', 'number'];
const searchIds = text => [...text.matchAll(/^(m\d+) \[/gm)].map(m => m[1]);
const saveId = text => /^Saved: (m\d+) /.exec(text)?.[1] || null;

async function worker(root) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-comparative-'));
  const previousDir = process.cwd();
  process.chdir(temp);
  process.env.HOME = temp;
  process.env.USERPROFILE = temp;
  process.env.OCTO_ARMS_MEMORY_FILE = path.join(temp, 'graph.json');
  process.env.OCTO_ARMS_RECIPE_DIR = path.join(temp, 'recipes');
  process.env.OCTO_ARMS_LOG_DIRS = temp;
  // The child starts with a minimal environment. Even accidental use of fetch
  // must fail rather than call an external service.
  let fetchAttempts = 0;
  globalThis.fetch = async () => { fetchAttempts++; throw new Error('Network disabled for this comparison.'); };
  const rows = [];
  let load = file => require(path.join(root, file));
  try {
    const memory = load('arms/memory.js').tools;
    const recipes = load('lib/recipes.js').build(() => { throw new Error('No installation in a preview benchmark.'); });
    const diagnose = load('arms/diagnose.js').tools;
    const synthesis = load('lib/synthesis.js');
    const call = (tools, name, args) => tools.find(t => t.name === name).handler(args);
    const save = async (...args) => saveId(await call(memory, 'memory_save', note(...args)));
    const search = query => searchIds(call(memory, 'memory_search', { query }));
    const recall = (query, extra = {}) => JSON.parse(call(memory, 'memory_recall', { query, expand: false, ...extra }));
    const preview = examples => JSON.parse(call(recipes, 'recipe_preview', { examples }));
    const log = async (tool, args) => JSON.parse(await call(diagnose, tool, args));
    async function test(id, category, kind, criterion, check) {
      try {
        fs.writeFileSync(process.env.OCTO_ARMS_MEMORY_FILE, JSON.stringify({ counter: 0, nodes: {}, links: [] }));
        const { pass, observed } = await check();
        rows.push({ id, category, kind, criterion, pass, observed });
      } catch (error) {
        rows.push({ id, category, kind, criterion, pass: false, observed: { unexpectedError: error.name } });
      }
    }

    // Expectations and fixtures fixed before running either version.
    await test('M1', 'Memory', 'target', 'Two Indic titles save independently; direct search and recall each select only their own record.', async () => {
      const first = await save('मिल', 'Synthetic note about a meeting.');
      const second = await save('माल', 'Synthetic note about supplies.');
      const result = { saved: [first, second], searches: [search('मिल'), search('माल')], recalls: ['मिल', 'माल'].map(q => recall(q).results.map(x => x.id)) };
      return { pass: !!first && !!second && first !== second && equal(result.searches, [[first], [second]]) && equal(result.recalls, [[first], [second]]), observed: result };
    });
    await test('M2', 'Memory', 'target', 'Single-character 火 search selects 火山, never unrelated 水田.', async () => {
      const first = await save('火山', 'Map label.');
      await save('水田', 'Map label.');
      const found = search('火');
      return { pass: equal(found, [first]), observed: { found } };
    });
    await test('M3', 'Memory', 'control', 'An incidental Latin letter plus an absent term does not return unrelated notes.', async () => {
      await save('Notebook', 'An index.');
      const found = search('a frobnicatorxyz');
      return { pass: equal(found, []), observed: { found } };
    });
    await test('M4', 'Memory', 'control', 'Accent folding deduplicates Résumé/RESUME and both search and recall find the original.', async () => {
      const id = await save('Résumé', 'Draft summary.');
      const duplicate = await save('RESUME', 'Other draft.');
      const result = { duplicateRefused: duplicate === null, search: search('resume'), recall: recall('resume').results.map(x => x.id) };
      return { pass: !!id && result.duplicateRefused && equal(result.search, [id]) && equal(result.recall, [id]), observed: result };
    });
    await test('M5', 'Memory', 'target', 'Clipped CJK excerpt still contains the late matching term 灯塔 and JSON stays within 256 characters.', async () => {
      const id = await save('旅行日记', '我们走过安静的村庄'.repeat(55) + '最后看见了灯塔');
      const r = recall('灯塔', { max_chars: 256 });
      const result = { ids: r.results.map(x => x.id), termInExcerpt: r.results[0]?.summary.includes('灯塔') || false, clipped: r.results[0]?.clipped || false, characters: JSON.stringify(r).length };
      return { pass: equal(result.ids, [id]) && result.termInExcerpt && result.clipped && result.characters <= 256, observed: result };
    });

    function conflictObserved(examples) {
      const r = preview(examples);
      return { candidates: r.candidates.length, conflicts: r.diagnosis?.conflicts ?? null, repairs: r.diagnosis?.repairs ?? null };
    }
    await test('R1', 'Recipes', 'target', 'Reject contradictory upper/lower examples and locate minimal conflict [1,2] with either single-example repair.', async () => {
      const r = conflictObserved([{ input: 'Mint', output: 'MINT' }, { input: 'LIME', output: 'lime' }, { input: '101', output: '101' }]);
      return { pass: r.candidates === 0 && equal(r.conflicts, [{ exampleNumbers: [1, 2], kind: 'inconsistent_examples' }]) && equal(r.repairs?.map(x => x.revisit), [[1], [2]]) && r.repairs.every(x => x.rulesMatchingRest > 0), observed: r };
    });
    await test('R2', 'Recipes', 'target', 'Reject an unsupported comma-join example, identify [1] alone, and retain the valid sorting evidence.', async () => {
      const r = conflictObserved([{ input: 'East\nWest', output: 'West, East' }, { input: 'zinc\nbrass', output: 'brass\nzinc' }]);
      return { pass: r.candidates === 0 && equal(r.conflicts, [{ exampleNumbers: [1], kind: 'unsupported_example' }]) && equal(r.repairs?.map(x => x.revisit), [[1]]) && r.repairs[0].rulesMatchingRest > 0, observed: r };
    });
    await test('R3', 'Recipes', 'control', 'An ambiguous identity example returns a question whose distinct outputs partition all matching rules.', async () => {
      const r = preview([{ input: 'Red', output: 'Red' }]);
      const tally = new Map();
      if (r.question) for (const p of r.candidates) {
        const text = synthesis.run(p, r.question.input);
        tally.set(text, (tally.get(text) || 0) + 1);
      }
      const faithful = !!r.question && tally.size > 1 && r.question.options.length === tally.size && r.question.options.every(o => tally.get(o.output) === o.count);
      return { pass: r.candidates.length > 1 && faithful, observed: { candidates: r.candidates.length, distinctOutputs: tally.size, faithful } };
    });
    await test('R4', 'Recipes', 'control', 'Infer one five-step rule and correctly transform an unseen list.', async () => {
      const r = preview([{ input: ' zebra \napple\nZEBRA\n  \n', output: '1. APPLE\n2. ZEBRA' }]);
      const out = r.candidates.length === 1 ? synthesis.run(r.candidates[0], '  pear \nbanana \nPear\n') : null;
      return { pass: equal(r.candidates, [uniqueRule]) && out === '1. BANANA\n2. PEAR', observed: { candidates: r.candidates, out } };
    });

    function evidence(r) {
      return { ids: r.matched.map(x => x.id), known: r.known, excerpt: r.untrusted_excerpt, window: r.evidence_window ?? null };
    }
    function latest(r) {
      return equal(r.ids, ['node-eaddrinuse']) && r.known && r.excerpt.includes('FATAL: EADDRINUSE') && !r.excerpt.includes('fetch is not a function');
    }
    await test('D1', 'Diagnostics', 'target', 'For a pasted log >20k characters, report the latest port failure rather than the obsolete startup error.', async () => {
      const r = evidence(await log('diagnose_error', { text: longLog }));
      return { pass: latest(r), observed: r };
    });
    await test('D2', 'Diagnostics', 'target', 'The same long fixture read from an allowed file reports the latest port failure.', async () => {
      fs.writeFileSync(path.join(temp, 'synthetic.log'), longLog);
      const r = evidence(await log('diagnose_log', { file: 'synthetic.log' }));
      return { pass: latest(r), observed: r };
    });
    await test('D3', 'Diagnostics', 'control', 'Short known port error remains correctly classified and excerpted.', async () => {
      const r = evidence(await log('diagnose_error', { text: knownLog }));
      return { pass: equal(r.ids, ['node-eaddrinuse']) && r.known && r.excerpt.includes('ERROR: EADDRINUSE'), observed: r };
    });
    await test('D4', 'Diagnostics', 'control', 'Short unknown warning is retained as evidence without a fabricated known failure.', async () => {
      const r = evidence(await log('diagnose_error', { text: unknownLog }));
      return { pass: equal(r.ids, []) && !r.known && r.excerpt.includes('WARNING: unusual synthetic condition'), observed: r };
    });

    if (fetchAttempts !== 0) throw new Error('Unexpected network attempt.');
    process.stdout.write(JSON.stringify({ rows, fetchAttempts }));
  } finally {
    process.chdir(previousDir);
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function snapshot(root) {
  // Same node binary, locale and timezone; no inherited service credentials.
  const child = spawnSync(process.execPath, [__filename, '--worker', root], {
    env: { PATH: path.dirname(process.execPath), TZ: 'UTC', LANG: 'C.UTF-8' },
    encoding: 'utf8', timeout: 20000
  });
  if (child.status !== 0) throw new Error('Worker could not complete on a checkout. Check the revision and supported Node version.');
  const report = JSON.parse(child.stdout);
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  return { revision: git('rev-parse', 'HEAD'), implementationDirty: !!git('status', '--porcelain', '--', 'arms', 'lib', 'knowledge', 'server.js'), ...report };
}

function totals(rows) {
  const counts = group => ({ passed: group.filter(r => r.pass).length, total: group.length });
  return { all: counts(rows), targets: counts(rows.filter(r => r.kind === 'target')), controls: counts(rows.filter(r => r.kind === 'control')) };
}

if (process.argv[2] === '--worker') {
  worker(path.resolve(process.argv[3])).catch(() => { process.exitCode = 1; });
} else {
  if (!process.argv[2]) throw new Error('Usage: node scripts/compare-genhacks.js /path/to/original [/path/to/candidate]');
  const baseline = snapshot(path.resolve(process.argv[2]));
  const candidate = snapshot(path.resolve(process.argv[3] || CURRENT));
  const matrix = baseline.rows.map((before, i) => {
    const { pass, observed, ...test } = before;
    const after = candidate.rows[i];
    if (after.id !== before.id || after.criterion !== before.criterion) throw new Error('Comparison criteria differ.');
    return { ...test, baseline: { pass, observed }, candidate: { pass: after.pass, observed: after.observed } };
  });
  const header = ({ rows, ...rest }) => ({ ...rest, totals: totals(rows) });
  console.log(JSON.stringify({ node: process.version, fixtureCharacters: longLog.length, baseline: header(baseline), candidate: header(candidate), matrix }, null, 2));
}
