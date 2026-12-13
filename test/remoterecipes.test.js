'use strict';
// Tests lib/remoterecipes.js against a tiny fake Upstash REST server (same style as
// test/remotearms.test.js). No real network, no real Upstash account.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let server;
const strings = new Map();
const sets = new Map();
let fail = false;

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (fail) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'forced failure' }));
      }
      const [cmd, key, value] = JSON.parse(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (cmd === 'SET') { strings.set(key, value); return res.end(JSON.stringify({ result: 'OK' })); }
      if (cmd === 'GET') return res.end(JSON.stringify({ result: strings.has(key) ? strings.get(key) : null }));
      if (cmd === 'DEL') { strings.delete(key); return res.end(JSON.stringify({ result: 1 })); }
      if (cmd === 'SADD') {
        if (!sets.has(key)) sets.set(key, new Set());
        sets.get(key).add(value);
        return res.end(JSON.stringify({ result: 1 }));
      }
      if (cmd === 'SMEMBERS') return res.end(JSON.stringify({ result: Array.from(sets.get(key) || []) }));
      if (cmd === 'SREM') { (sets.get(key) || new Set()).delete(value); return res.end(JSON.stringify({ result: 1 })); }
      res.end(JSON.stringify({ error: 'unknown command' }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
});

after(() => server.close());
beforeEach(() => { strings.clear(); sets.clear(); fail = false; });

function load(configured) {
  delete require.cache[require.resolve('../lib/remoterecipes')];
  if (configured) {
    process.env.UPSTASH_REDIS_REST_URL = 'http://127.0.0.1:' + server.address().port;
    process.env.UPSTASH_REDIS_REST_TOKEN = 'test-token';
  } else {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  }
  return require('../lib/remoterecipes');
}

const record = (name, steps) => JSON.stringify({ version: 1, name, steps }) + '\n';
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'octo-rrecipes-'));

test('disabled when env vars are not set: configured() is false, push/pull/remove are no-ops', async () => {
  const r = load(false);
  assert.strictEqual(r.configured(), false);
  assert.strictEqual(await r.push('pack_list', record('pack_list', ['unique', 'checklist'])), false);
  assert.strictEqual(await r.pull(tmpdir()), 0);
  assert.strictEqual(await r.remove('pack_list'), false);
});

test('push then pull restores the exact record in a fresh directory', async () => {
  const r = load(true);
  const raw = record('pack_list', ['trim', 'unique', 'checklist']);
  assert.strictEqual(await r.push('pack_list', raw), true);
  const dir = tmpdir();
  assert.strictEqual(await r.pull(dir), 1);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'pack_list.json'), 'utf8'), raw);
});

test('remove drops the recipe so a later pull no longer restores it', async () => {
  const r = load(true);
  await r.push('pack_list', record('pack_list', ['sort']));
  await r.remove('pack_list');
  const dir = tmpdir();
  assert.strictEqual(await r.pull(dir), 0);
  assert.deepStrictEqual(fs.readdirSync(dir), []);
});

test('a tampered store cannot write outside the directory or restore non-recipe content', async () => {
  const r = load(true);
  // Planted directly in the fake store, bypassing push()'s own check.
  const bad = {
    '../evil': record('../evil', ['sort']),
    code: 'module.exports = { tools: [] }',
    wrongname: record('other', ['sort']),
    custom_step: record('custom_step', ['run_shell']),
  };
  for (const [name, raw] of Object.entries(bad)) {
    strings.set('octo_arms_recipe:' + name, raw);
    if (!sets.has('octo_arms_recipes_index')) sets.set('octo_arms_recipes_index', new Set());
    sets.get('octo_arms_recipes_index').add(name);
  }
  const dir = tmpdir();
  assert.strictEqual(await r.pull(dir), 0);
  assert.deepStrictEqual(fs.readdirSync(dir), []);
  assert.strictEqual(fs.existsSync(path.join(dir, '..', 'evil.json')), false);
});

test('push refuses an invalid record and never sends it', async () => {
  const r = load(true);
  await assert.rejects(() => r.push('pack_list', 'not a recipe'), /invalid recipe/i);
  assert.strictEqual(strings.size, 0);
});

test('pull never overwrites a recipe that is already on disk', async () => {
  const r = load(true);
  await r.push('pack_list', record('pack_list', ['sort']));
  const dir = tmpdir();
  const local = record('pack_list', ['unique']);
  fs.writeFileSync(path.join(dir, 'pack_list.json'), local);
  assert.strictEqual(await r.pull(dir), 0);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'pack_list.json'), 'utf8'), local);
});

test('push rejects (caller must catch) when the remote store errors', async () => {
  const r = load(true);
  fail = true;
  await assert.rejects(() => r.push('pack_list', record('pack_list', ['sort'])), /Upstash SET failed/);
});
