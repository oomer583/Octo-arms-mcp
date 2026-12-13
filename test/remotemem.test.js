'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
let remote;

const before = { ...process.env };
const fetch = global.fetch;
const note = {
  id: 'm1', type: 'note', title: 'বিজ্ঞান', summary: 'Science fair', tags: ['café'],
  date: '2026-12-11', created: '2026-12-11T18:00:00Z',
};
const graph = { counter: 1, nodes: { m1: note }, links: [] };
const snapshot = n => JSON.stringify({ ...graph, counter: n });
const reply = result => new Response(JSON.stringify({ result }));
let dir, file, cache, writes;

beforeEach(() => {
  // Each fixture starts a fresh mirror (including its paused/queue state).
  delete require.cache[require.resolve('../lib/remotemem')];
  remote = require('../lib/remotemem'); // intentionally before loading config
  Object.assign(process.env, {
    UPSTASH_REDIS_REST_URL: 'https://mirror.invalid',
    UPSTASH_REDIS_REST_TOKEN: 'test-token',
    OCTO_ARMS_MEMORY_KEY: 'graph-fixture',
  });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-remotemem-'));
  file = path.join(dir, 'memory.json');
  cache = null;
  writes = [];
  global.fetch = async (_url, options) => {
    const [cmd, key, value] = JSON.parse(options.body);
    assert.equal(key, 'graph-fixture');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    if (cmd === 'GET') return reply(cache);
    assert.equal(cmd, 'SET');
    cache = value;
    writes.push(value);
    return reply('OK');
  };
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  global.fetch = fetch;
  process.env = { ...before };
});

test('configuration follows environment loaded after require, and missing token disables requests', async () => {
  assert.equal(remote.configured(), true);
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  assert.equal(remote.configured(), false);
  assert.equal(await remote.pull(file), false);
  assert.equal(await remote.push(snapshot(1)), false);
  assert.deepEqual(writes, []);
});

test('cold restore preserves UTF-8 and always leaves an existing local file alone', async () => {
  assert.equal(await remote.pull(file), false);
  assert.equal(fs.existsSync(file), false);
  assert.equal(await remote.push(snapshot(1)), true);
  assert.equal(await remote.pull(file), true);
  assert.equal(fs.readFileSync(file, 'utf8'), snapshot(1));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);
  cache = snapshot(2);
  assert.equal(await remote.pull(file), false);
  assert.equal(fs.readFileSync(file, 'utf8'), snapshot(1));
  assert.deepEqual(fs.readdirSync(dir), ['memory.json']);
});

test('partial graphs, bad counters, dangling links and malformed responses leave disk untouched', async () => {
  for (const value of [
    false, '', 'not json', '{}', JSON.stringify({ ...graph, counter: 0 }),
    JSON.stringify({ ...graph, nodes: { m1: { id: 'm1' } } }),
    JSON.stringify({ ...graph, links: [{ from: 'm1', to: 'm2', relation: 'supports' }] }),
    ' '.repeat(4 * 1024 * 1024 + 1),
  ]) {
    cache = value;
    await assert.rejects(remote.pull(file), /Invalid remote memory/);
  }
  global.fetch = async () => new Response('{}');
  await assert.rejects(remote.pull(file), /GET failed/);
  assert.deepEqual(fs.readdirSync(dir), []);
  await assert.rejects(remote.push(snapshot(2)), /paused/);
  assert.deepEqual(writes, []);
});

test('writes serialize, coalesce queued snapshots, and always finish on the newest graph', async () => {
  const fake = global.fetch;
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  global.fetch = async (...args) => {
    if (JSON.parse(args[1].body)[2] === snapshot(1)) await blocked;
    return fake(...args);
  };
  const first = remote.push(snapshot(1));
  await new Promise(resolve => setImmediate(resolve));
  const middle = remote.push(snapshot(2));
  const last = remote.push(snapshot(3));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, []);
  release();
  assert.deepEqual(await Promise.all([first, middle, last]), [true, true, true]);
  assert.deepEqual(writes, [snapshot(1), snapshot(3)]);
});

test('URL validation and response errors do not disclose credentials or poison the queue', async () => {
  const fake = global.fetch;
  const original = process.env.UPSTASH_REDIS_REST_URL;
  process.env.UPSTASH_REDIS_REST_URL = 'http://mirror.invalid';
  await assert.rejects(remote.push(snapshot(1)), /HTTPS/);
  process.env.UPSTASH_REDIS_REST_URL = original;
  global.fetch = async () => new Response(JSON.stringify({ error: 'test-token' }));
  await assert.rejects(remote.push(snapshot(1)), { message: 'Upstash SET failed' });
  global.fetch = fake;
  assert.equal(await remote.push(snapshot(2)), true);
  assert.equal(cache, snapshot(2));
});

test('request deadline covers stalled response bodies', async () => {
  const timeout = AbortSignal.timeout;
  const controller = new AbortController();
  let delay;
  AbortSignal.timeout = ms => { delay = ms; return controller.signal; };
  try {
    global.fetch = async (_, { signal }) => new Response(new ReadableStream({
      start(stream) {
        signal.addEventListener('abort', () => stream.error(new Error('aborted')));
        setImmediate(() => controller.abort());
      },
    }));
    await assert.rejects(remote.pull(file), /timed out/);
    assert.equal(delay, 5000);
    assert.equal(fs.existsSync(file), false);
  } finally { AbortSignal.timeout = timeout; }
});
