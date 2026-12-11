'use strict';
// Tests lib/remotemem.js against a tiny fake HTTP server that speaks the
// same shape as Upstash's REST API (POST body is a Redis command array,
// JSON reply is { result }). No real network, no real Upstash account.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let server;
let base;
const store = new Map();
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
      if (cmd === 'SET') { store.set(key, value); return res.end(JSON.stringify({ result: 'OK' })); }
      if (cmd === 'GET') { return res.end(JSON.stringify({ result: store.has(key) ? store.get(key) : null })); }
      res.end(JSON.stringify({ error: 'unknown command' }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
});

after(() => { server.close(); });
beforeEach(() => { store.clear(); fail = false; });

function freshModule(env) {
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const prevKey = process.env.OCTO_ARMS_MEMORY_KEY;
  Object.assign(process.env, env);
  const resolved = require.resolve('../lib/remotemem');
  delete require.cache[resolved];
  const mod = require('../lib/remotemem');
  // restore so later tests in this process aren't affected by leftover env
  return { mod, restore: () => {
    process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
    process.env.OCTO_ARMS_MEMORY_KEY = prevKey;
    delete require.cache[resolved];
  } };
}

test('disabled when env vars are not set: configured() is false, pull/push are no-ops', async () => {
  const { mod, restore } = freshModule({ UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' });
  try {
    assert.strictEqual(mod.configured(), false);
    assert.strictEqual(await mod.pull(path.join(os.tmpdir(), 'nope.json')), false);
    assert.strictEqual(await mod.push('{}'), false);
  } finally { restore(); }
});

test('push then pull round-trips the same text through the fake store', async () => {
  const { mod, restore } = freshModule({ UPSTASH_REDIS_REST_URL: base, UPSTASH_REDIS_REST_TOKEN: 'test-token', OCTO_ARMS_MEMORY_KEY: 'k1' });
  try {
    assert.strictEqual(mod.configured(), true);
    const payload = JSON.stringify({ counter: 2, nodes: { m1: { id: 'm1' } }, links: [] });
    assert.strictEqual(await mod.push(payload), true);
    assert.strictEqual(store.get('k1'), payload);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-remotemem-'));
    const file = path.join(dir, 'sub', 'memory.json');
    const restored = await mod.pull(file);
    assert.strictEqual(restored, true);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), payload);
    fs.rmSync(dir, { recursive: true, force: true });
  } finally { restore(); }
});

test('pull returns false (does not throw) when nothing has been pushed yet', async () => {
  const { mod, restore } = freshModule({ UPSTASH_REDIS_REST_URL: base, UPSTASH_REDIS_REST_TOKEN: 'test-token', OCTO_ARMS_MEMORY_KEY: 'never-set' });
  try {
    const file = path.join(os.tmpdir(), 'octo-remotemem-empty-' + Date.now() + '.json');
    assert.strictEqual(await mod.pull(file), false);
    assert.strictEqual(fs.existsSync(file), false);
  } finally { restore(); }
});

test('push rejects (caller must catch) when the remote store errors', async () => {
  const { mod, restore } = freshModule({ UPSTASH_REDIS_REST_URL: base, UPSTASH_REDIS_REST_TOKEN: 'test-token', OCTO_ARMS_MEMORY_KEY: 'k2' });
  try {
    fail = true;
    await assert.rejects(() => mod.push('{}'));
  } finally { restore(); }
});
