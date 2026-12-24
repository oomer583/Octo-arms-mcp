'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { recall } = require('../lib/recall');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-multilingual-'));
process.env.OCTO_ARMS_MEMORY_FILE = path.join(temp, 'graph.json');
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
const { tools, FILE } = require('../arms/memory');
const tool = (name, args) => tools.find(t => t.name === name).handler(args);
after(() => fs.rmSync(temp, { recursive: true, force: true }));

test('separate Hindi and Assamese titles survive saving, searching and recall', async () => {
  const pairs = [['कल', 'कुल'], ['দিন', 'দান']];
  for (const [left, right] of pairs) {
    for (const title of [left, right]) {
      assert.match(await tool('memory_save', { title, type: 'note', summary: 'A label.' }), /^Saved:/);
    }
    for (const [query, other] of [[left, right], [right, left]]) {
      const before = fs.readFileSync(FILE);
      const result = tool('memory_search', { query });
      assert.ok(result.includes(query) && !result.includes(other), result);
      assert.deepEqual(JSON.parse(tool('memory_recall', { query })).results.map(x => x.title), [query]);
      assert.deepEqual(fs.readFileSync(FILE), before);
    }
  }
});

test('single-character searches are not mistaken for requests for recent notes', async () => {
  for (const title of ['山', '海']) {
    await tool('memory_save', { title, type: 'note', summary: 'Terrain.' });
  }
  const result = tool('memory_search', { query: '山' });
  assert.match(result, /山/);
  assert.doesNotMatch(result, /海/);
});

test('short Latin queries match standalone labels, not incidental letters or numbers', async () => {
  for (const [title, summary] of [
    ['Calendar 10', 'March agenda.'], ['Plan A', 'Option A agenda.'], ['Plan 1', 'Option 1.']
  ]) await tool('memory_save', { title, summary, type: 'event' });
  const search = query => tool('memory_search', { query, type: 'event' });
  assert.match(search('a zephyrxyz'), /^No matching memory/);
  assert.match(search('a'), /Plan A/);
  assert.doesNotMatch(search('a'), /Calendar/);
  assert.match(search('1'), /Plan 1/);
  assert.doesNotMatch(search('1'), /Calendar 10/);
  assert.match(search('?!'), /^No matching memory/);
  assert.match(search('   '), /Calendar 10/);
});

test('Latin folding still prevents duplicate titles and accepts decomposed input', async () => {
  const note = { type: 'project', summary: 'Menu.' };
  await tool('memory_save', { ...note, title: 'Café' });
  assert.match(await tool('memory_save', { ...note, title: 'CAFE' }), /already exists/);
  assert.match(tool('memory_search', { query: 'Cafe\u0301' }), /Café/);
});

test('clipped evidence in unspaced text centers on the matching segment, not the paragraph', () => {
  const summary = '我们每天去公园散步'.repeat(50) + '我们在学习机器人设计';
  const graph = { nodes: { m1: { id: 'm1', type: 'note', title: '工作日志', summary } } };
  const answer = recall(graph, { query: '机器人', max_chars: 256 });
  assert.equal(answer.results[0].matches.join(''), '机器人');
  assert.equal(answer.results[0].clipped, true);
  assert.match(answer.results[0].summary, /机器人/);
  assert.ok(JSON.stringify(answer).length <= 256);
});
