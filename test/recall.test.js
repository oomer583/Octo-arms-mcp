'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { recall } = require('../lib/recall');

// Isolate the real memory arm from the operator's data and optional mirror.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-recall-'));
process.env.OCTO_ARMS_MEMORY_FILE = path.join(temp, 'graph.json');
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
const { tools, FILE } = require('../arms/memory');
const run = (name, args) => tools.find(t => t.name === name).handler(args);
after(() => fs.rmSync(temp, { recursive: true, force: true }));

const node = (id, title, type = 'note', summary = 'Context') => ({ id, type, title, summary, date: '2026-12-10' });
const club = {
  nodes: {
    m1: node('m1', 'Robotics fair', 'project'),
    m2: node('m2', 'Use the side entrance', 'decision'),
    m3: node('m3', 'Meet at 8:15', 'event'),
    m4: node('m4', 'Device check'),
    m5: node('m5', 'Unrelated note'),
  },
  links: [
    { from: 'm2', to: 'm1', relation: 'decided for', date: '2026-12-09' },
    { from: 'm1', to: 'm3', relation: 'scheduled' },
    { from: 'm3', to: 'm4', relation: 'followed by' },
    { from: 'm2', to: 'm1', relation: 'duplicate' },
    { from: 'm1', to: 'm1', relation: 'cycle' },
    { from: 'm1', to: 'm999', relation: 'dangling' },
  ],
};
const ids = result => result.results.map(r => r.id);

test('recall preserves evidence and edge direction, with no second hop, duplicates or mutations', () => {
  const original = JSON.stringify(club);
  const answer = recall(club, { query: 'Robotics fair' });
  assert.deepEqual(ids(answer), ['m1', 'm2', 'm3']);
  assert.deepEqual(answer.results[0].matches, ['robotics', 'fair']);
  assert.equal(answer.results[0].via, null);
  assert.deepEqual(answer.results[1].via, { from: 'm2', to: 'm1', relation: 'decided for' });
  assert.deepEqual(answer.results[2].via, { from: 'm1', to: 'm3', relation: 'scheduled' });
  assert.ok(answer.results[0].score > answer.results[1].score && answer.results[1].score > 0);
  assert.equal(answer.truncated, false);
  assert.deepEqual(ids(recall(club, { query: 'fair', expand: false })), ['m1']);
  assert.equal(JSON.stringify(club), original);
});

test('BM25 weights rare context and fields, caps repeated evidence and resolves ties', () => {
  const graph = { nodes: {
    m1: node('m1', 'Club club club'), m2: node('m2', 'Club event'),
    m3: node('m3', 'Club', 'note', 'seedling'), m4: node('m4', 'Joint club'),
    m5: { ...node('m5', 'Joint club'), date: '2026-12-11' },
  } };
  const rank = query => recall(graph, { query });
  assert.equal(ids(rank('club seedling'))[0], 'm3');
  assert.deepEqual(rank('club club'), rank('club'));
  assert.deepEqual(ids(rank('joint')), ['m5', 'm4']);
  const fieldGraph = { nodes: {
    m1: node('m1', 'Plan', 'note', 'school'),
    m2: { ...node('m2', 'Plan', 'note', ''), tags: ['school'] },
    m3: node('m3', 'School'),
  } };
  assert.deepEqual(ids(recall(fieldGraph, { query: 'school' })), ['m3', 'm2', 'm1']);
});

test('single-edit corrections need a unique candidate and honor exact matches', () => {
  for (const query of ['robotcis', 'robtics', 'robootics', 'robotiks']) {
    const [hit] = recall(club, { query }).results;
    assert.equal(hit.id, 'm1');
    assert.deepEqual(hit.matches, ['robotics']);
    assert.ok(hit.score < recall(club, { query: 'robotics' }).results[0].score);
  }
  const graph = { nodes: { m1: node('m1', 'Team 12345 board'), m2: node('m2', 'Teams 12346 beard') } };
  assert.deepEqual(ids(recall(graph, { query: 'teams' })), ['m2']);
  assert.deepEqual(ids(recall(graph, { query: 'boerd' })), ['m1']);
  for (const query of ['teamz', 'buard', '12347', 'tea']) assert.deepEqual(ids(recall(graph, { query })), []);
});

test('Unicode word handling preserves vowel signs and supports accent folding', () => {
  const graph = { nodes: {
    m1: node('m1', 'Café İş'), m2: node('m2', 'किताबों का मेला'),
    m3: node('m3', 'অসমীয়া পাঠ'), m4: node('m4', '机器人比赛'), m5: node('m5', 'कुल'),
  } };
  for (const [query, id] of [['cafe', 'm1'], ['is', 'm1'], ['किताबों', 'm2'], ['অসমীয়া', 'm3'], ['机器人', 'm4']]) {
    assert.deepEqual(ids(recall(graph, { query })), [id]);
  }
  assert.deepEqual(ids(recall(graph, { query: 'कल' })), []);
});

test('strict budget counts JSON escaping and never leaves half an emoji or an orphaned link', () => {
  const graph = JSON.parse(JSON.stringify(club));
  graph.nodes.m1.summary = '𝌆🚲"\n'.repeat(130) + 'sprocket near the end.';
  graph.nodes.m3.summary = 'text\t'.repeat(180);
  for (let max_chars = 256; max_chars < 3800; max_chars += 31) {
    const answer = recall(graph, { query: 'sprocket', max_chars });
    assert.ok(JSON.stringify(answer).length <= max_chars, 'size ' + max_chars);
    assert.equal(answer.results[0].id, 'm1');
    assert.match(answer.results[0].summary, /sprocket/);
    for (const row of answer.results) {
      assert.doesNotMatch(row.summary, /[\uD800-\uDFFF]/u);
      if (row.via) assert.ok(ids(answer).includes(row.via.from) && ids(answer).includes(row.via.to));
    }
  }
  const tight = recall(graph, { query: 'sprocket', max_chars: 256 });
  assert.equal(tight.results[0].clipped, true);
  assert.equal(tight.truncated, true);
  const limited = recall(club, { query: 'robotics', limit: 1 });
  assert.deepEqual(ids(limited), ['m1']);
  assert.equal(limited.truncated, true);
  const verbose = { nodes: { m1: node('m1', 'hall' + '"'.repeat(110)) } };
  assert.deepEqual(recall(verbose, { query: 'hall', max_chars: 256 }), { results: [], truncated: true });
});

test('rejects invalid requests and never falls back to a recent or random note', () => {
  for (const query of [undefined, 42, '', '   ', '?!', 'x'.repeat(257), Array.from({ length: 17 }, (_, i) => i).join(' ')]) {
    assert.throws(() => recall(club, { query }), /query/);
  }
  for (const extra of [{ expand: 1 }, { limit: 0 }, { limit: 13 }, { max_chars: 200 }, { max_chars: 8193 }, { max_chars: 512.5 }]) {
    assert.throws(() => recall(club, { query: 'fair', ...extra }), /expand|limit|max_chars/);
  }
  for (const graph of [club, { nodes: {}, links: [] }]) {
    assert.deepEqual(recall(graph, { query: 'comets' }), { results: [], truncated: false });
  }
});

test('browser script and Node module give identical rankings for the same fixture', () => {
  const source = fs.readFileSync(require.resolve('../lib/recall'), 'utf8');
  const browser = {};
  vm.runInNewContext(source, browser);
  for (const query of ['robotcis fair', 'entrance', 'nonsense']) {
    assert.equal(JSON.stringify(browser.OctoRecall.recall(club, { query })), JSON.stringify(recall(club, { query })));
  }
});

test('registered tool reads fresh saved context after update and delete, without writes on recall', async () => {
  fs.writeFileSync(FILE, JSON.stringify({ counter: 0, nodes: {}, links: [] }));
  await run('memory_save', { title: 'School garden', summary: 'Prepare seedlings', type: 'project' });
  const note = { title: 'Use barrels', summary: 'Collect rain', type: 'decision' };
  await assert.rejects(run('memory_save', { ...note, links: [{ target: 'm1', relation: '   ' }] }), /relation/);
  await run('memory_save', { ...note, links: [{ target: 'm1', relation: '  for  ' }] });
  const before = fs.readFileSync(FILE);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(FILE).mode & 0o077, 0);
    assert.equal(fs.statSync(FILE + '.bak').mode & 0o077, 0);
  }
  assert.equal(fs.readdirSync(temp).some(file => file.endsWith('.tmp')), false);
  const ask = () => JSON.parse(run('memory_recall', { query: 'garden' }));
  assert.deepEqual(ids(ask()), ['m1', 'm2']);
  assert.equal(ask().results[1].via.relation, 'for');
  assert.deepEqual(fs.readFileSync(FILE), before);
  await run('memory_update', { id: 'm2', summary: 'Collect water' });
  assert.equal(ask().results[1].summary, 'Collect water');
  await run('memory_delete', { id: 'm2' });
  assert.deepEqual(ids(ask()), ['m1']);
  assert.throws(() => run('memory_get', { id: ['m1'] }), /not found/);
  await assert.rejects(run('memory_link', { from: 'm1', to: ['m1'], relation: 'invalid' }), /not found/);
});

test('registered tool suppresses secret-shaped legacy records and redacts contacts and links', () => {
  const fixture = JSON.parse(JSON.stringify(club));
  fixture.nodes.m1.summary = 'Contact the team at student@example.org';
  fixture.nodes.m2.summary = 'token = sample-value';
  fixture.links[1].relation = 'room@example.org';
  fs.writeFileSync(FILE, JSON.stringify(fixture));
  const text = run('memory_recall', { query: 'robotics fair' });
  assert.doesNotMatch(text, /@example|sample-value/);
  assert.deepEqual(ids(JSON.parse(text)), ['m1', 'm3']);
  assert.match(text, /<email>/);
  assert.throws(() => run('memory_recall', { query: 'password: example' }), /password/);
});

test('fixture benchmark uses temporary data and exposes its misses', () => {
  const before = fs.readFileSync(FILE);
  const output = execFileSync(process.execPath, [require.resolve('../scripts/benchmark-recall'), '--json'], { encoding: 'utf8' });
  assert.deepEqual(fs.readFileSync(FILE), before);
  const { metrics, observations } = JSON.parse(output);
  assert.equal(observations.length, 18);
  assert.deepEqual(metrics.map(x => x.hitsAt3), [10, 12, 12, 15]);
  assert.ok(metrics.every(x => x.correctEmpty === 2));
  assert.deepEqual(observations.find(x => x.query === 'tran').recall, []);
});

test('a stale counter cannot silently overwrite a note or the last backup', async () => {
  fs.writeFileSync(FILE, JSON.stringify({ counter: 0, nodes: {}, links: [] }));
  const note = { type: 'note', title: 'First', summary: 'Keep this' };
  await run('memory_save', note);
  const stale = JSON.parse(fs.readFileSync(FILE));
  stale.counter = 0;
  fs.writeFileSync(FILE, JSON.stringify(stale));
  const before = fs.readFileSync(FILE + '.bak');
  await assert.rejects(run('memory_save', { ...note, title: 'Second' }), /Invalid memory graph/);
  assert.deepEqual(JSON.parse(fs.readFileSync(FILE)), stale);
  assert.deepEqual(fs.readFileSync(FILE + '.bak'), before);
});

test('inline links cannot target the new node or repeat the same edge', async () => {
  fs.writeFileSync(FILE, JSON.stringify({ counter: 0, nodes: {}, links: [] }));
  const note = { type: 'note', title: 'First', summary: 'Remember this' };
  const edge = { target: 'm1', relation: 'for' };
  await assert.rejects(run('memory_save', { ...note, links: [edge] }), /itself/);
  await run('memory_save', note);
  await run('memory_save', { ...note, title: 'Second', links: [edge, edge, { ...edge, relation: 'after' }] });
  assert.deepEqual(JSON.parse(fs.readFileSync(FILE)).links.map(l => l.relation), ['for', 'after']);
});
