'use strict';
// Tests lib/remotearms.js against a tiny fake HTTP server that speaks the
// same shape as Upstash's REST API (POST body is a Redis command array,
// JSON reply is { result }). No real network, no real Upstash account.
// Same style as test/remotemem.test.js, extended with set commands (SADD,
// SMEMBERS, SREM) since remotearms keeps an index of which arms it holds.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let server;
let base;
const strings = new Map();
const sets = new Map(); // key -> Set
let fail = false; // when true, the fake Upstash answers with an error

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
      if (cmd === 'GET') { return res.end(JSON.stringify({ result: strings.has(key) ? strings.get(key) : null })); }
      if (cmd === 'DEL') { strings.delete(key); return res.end(JSON.stringify({ result: 1 })); }
      if (cmd === 'SADD') {
        if (!sets.has(key)) sets.set(key, new Set());
        sets.get(key).add(value);
        return res.end(JSON.stringify({ result: 1 }));
      }
      if (cmd === 'SMEMBERS') return res.end(JSON.stringify({ result: Array.from(sets.get(key) || []) }));
      if (cmd === 'SREM') {
        if (sets.has(key)) sets.get(key).delete(value);
        return res.end(JSON.stringify({ result: 1 }));
      }
      res.end(JSON.stringify({ error: 'unknown command' }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
});

after(() => { server.close(); });
beforeEach(() => { strings.clear(); sets.clear(); fail = false; });

function freshModule(env) {
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const prevKey = process.env.OCTO_ARMS_ARMS_INDEX_KEY;
  Object.assign(process.env, env);
  const resolved = require.resolve('../lib/remotearms');
  delete require.cache[resolved];
  const mod = require('../lib/remotearms');
  return { mod, restore: () => {
    process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
    process.env.OCTO_ARMS_ARMS_INDEX_KEY = prevKey;
    delete require.cache[resolved];
  } };
}

test('disabled when env vars are not set: configured() is false, pull/push are no-ops', async () => {
  const { mod, restore } = freshModule({ UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' });
  try {
    assert.strictEqual(mod.configured(), false);
    assert.strictEqual(await mod.pull(os.tmpdir()), 0);
    assert.strictEqual(await mod.push('adder9', 'module.exports = {};'), false);
  } finally { restore(); }
});

test('push then pull restores the file under the right name in a fresh directory', async () => {
  const { mod, restore } = freshModule({ UPSTASH_REDIS_REST_URL: base, UPSTASH_REDIS_REST_TOKEN: 'test-token', OCTO_ARMS_ARMS_INDEX_KEY: 'idx1' });
  try {
    assert.strictEqual(mod.configured(), true);
    const code = "module.exports = { tools: [{ name: 'adder9' }] };";
    assert.strictEqual(await mod.push('adder9_arm', code), true);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-remotearms-'));
    const restored = await mod.pull(dir);
    assert.strictEqual(restored, 1);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'adder9_arm.js'), 'utf8'), code);
    fs.rmSync(dir, { recursive: true, force: true });
  } finally { restore(); }
});

test('pull restores every pushed arm, and returns 0 (does not throw) when none were pushed', async () => {
  const { mod, restore } = freshModule({ UPSTASH_REDIS_REST_URL: base, UPSTASH_REDIS_REST_TOKEN: 'test-token', OCTO_ARMS_ARMS_INDEX_KEY: 'idx2' });
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-remotearms-empty-'));
    assert.strictEqual(await mod.pull(dir), 0);
    assert.deepStrictEqual(fs.readdirSync(dir), []);

    await mod.push('one_arm', 'module.exports = { tools: [] };');
    await mod.push('two_arm', 'module.exports = { tools: [] };');
    const restored = await mod.pull(dir);
    assert.strictEqual(restored, 2);
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['one_arm.js', 'two_arm.js']);
    fs.rmSync(dir, { recursive: true, force: true });
  } finally { restore(); }
});

test('remove() drops the arm from the index so a later pull no longer restores it', async () => {
  const { mod, restore } = freshModule({ UPSTASH_REDIS_REST_URL: base, UPSTASH_REDIS_REST_TOKEN: 'test-token', OCTO_ARMS_ARMS_INDEX_KEY: 'idx3' });
  try {
    await mod.push('gone_arm', 'module.exports = { tools: [] };');
    assert.strictEqual(await mod.remove('gone_arm'), true);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-remotearms-removed-'));
    assert.strictEqual(await mod.pull(dir), 0);
    fs.rmSync(dir, { recursive: true, force: true });
  } finally { restore(); }
});

test('push rejects (caller must catch) when the remote store errors', async () => {
  const { mod, restore } = freshModule({ UPSTASH_REDIS_REST_URL: base, UPSTASH_REDIS_REST_TOKEN: 'test-token', OCTO_ARMS_ARMS_INDEX_KEY: 'idx4' });
  try {
    fail = true;
    await assert.rejects(() => mod.push('bad_arm', 'module.exports = {};'));
  } finally { restore(); }
});
