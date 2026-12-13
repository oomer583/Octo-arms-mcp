'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const remote = require('../lib/remotearms'); // intentionally imported before env is set

const fetch = global.fetch;
const before = { ...process.env };
const source = '// Café 日\nmodule.exports = { tools: [] };\n';
let hash, dir, calls;

// In-process fake. Never dispatch an HTTP request or run the returned JS.
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-remotearms-'));
  hash = new Map();
  calls = [];
  Object.assign(process.env, {
    UPSTASH_REDIS_REST_URL: 'https://mirror.invalid',
    UPSTASH_REDIS_REST_TOKEN: randomBytes(24).toString('hex'),
    OCTO_ARMS_SECRET: randomBytes(24).toString('hex'),
    OCTO_ARMS_APPROVE_SECRET: randomBytes(24).toString('hex'),
    OCTO_ARMS_ARM_SIGNING_KEY: randomBytes(32).toString('hex'),
    OCTO_ARMS_TRUSTED_JS: '1',
    OCTO_ARMS_ARMS_INDEX_KEY: 'fixture',
    OCTO_ARMS_ARMS: '',
  });
  global.fetch = async (_url, options) => {
    assert.equal(options.body.includes(process.env.OCTO_ARMS_ARM_SIGNING_KEY), false);
    const [cmd, key, name, value] = JSON.parse(options.body);
    calls.push(cmd);
    assert.equal(key, 'fixture:signed:v1');
    let result;
    if (cmd === 'HSET') {
      result = hash.has(name) ? 0 : 1;
      hash.set(name, value);
    } else if (cmd === 'HDEL') result = Number(hash.delete(name));
    else if (cmd === 'HGETALL') result = [...hash.entries()].flat();
    else throw new Error('Unexpected command');
    return new Response(JSON.stringify({ result }));
  };
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  global.fetch = fetch;
  process.env = { ...before };
});

test('trusted JS and a separate key are both required even with a memory mirror', async () => {
  assert.equal(remote.configured(), true);
  const env = process.env;
  const signingKey = env.OCTO_ARMS_ARM_SIGNING_KEY;
  for (const key of ['', 'short', env.OCTO_ARMS_SECRET, env.OCTO_ARMS_APPROVE_SECRET, env.UPSTASH_REDIS_REST_TOKEN]) {
    env.OCTO_ARMS_ARM_SIGNING_KEY = key;
    assert.equal(remote.configured(), false);
    assert.equal(await remote.pull(dir), 0);
    assert.equal(await remote.push('example', source), false);
    assert.equal(await remote.remove('example'), false);
  }
  env.OCTO_ARMS_ARM_SIGNING_KEY = signingKey;
  env.OCTO_ARMS_TRUSTED_JS = '';
  assert.equal(remote.configured(), false);
  env.OCTO_ARMS_TRUSTED_JS = '1';
  env.UPSTASH_REDIS_REST_URL = '';
  assert.equal(remote.configured(), false);
  assert.deepEqual(calls, []);
});

test('cold restore preserves exact UTF-8 bytes, identical local files and deletion order', async () => {
  assert.equal(await remote.pull(dir), 0);
  await Promise.all([remote.push('first', source), remote.push('second', source), remote.remove('second')]);
  assert.deepEqual(calls, ['HGETALL', 'HSET', 'HSET', 'HDEL']);
  assert.equal(await remote.pull(dir), 1);
  assert.deepEqual(fs.readdirSync(dir), ['first.js']);
  assert.equal(fs.readFileSync(path.join(dir, 'first.js'), 'utf8'), source);
  assert.equal(await remote.pull(dir), 0);
  assert.equal(await remote.remove('first'), true);
  assert.equal(hash.size, 0);
});

test('accepts object-shaped HGETALL results and never replaces a different local file', async () => {
  await remote.push('first', source);
  await remote.push('second', source);
  global.fetch = async () => new Response(JSON.stringify({ result: Object.fromEntries(hash) }));
  const file = path.join(dir, 'second.js');
  fs.writeFileSync(file, 'local');
  await assert.rejects(remote.pull(dir), /conflict/);
  assert.deepEqual(fs.readdirSync(dir), ['second.js']);
  assert.equal(fs.readFileSync(file, 'utf8'), 'local');
  fs.rmSync(file);
  assert.equal(await remote.pull(dir), 2);
});

test('legacy records, modified bytes, renamed entries and other keys fail before any install', async () => {
  await remote.push('first', source);
  await remote.push('second', source);
  const signed = hash.get('second');
  for (const invalid of [source, signed + ' ', hash.get('first')]) {
    hash.set('second', invalid);
    await assert.rejects(remote.pull(dir), /unsigned|signature/);
    assert.deepEqual(fs.readdirSync(dir), []);
  }
  hash.set('second', signed);
  process.env.OCTO_ARMS_ARM_SIGNING_KEY = randomBytes(32).toString('hex');
  await assert.rejects(remote.pull(dir), /signature/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('rejects built-in and reserved names before remote writes or local restore', async () => {
  for (const name of ['memory', 'recipes', 'index', 'bad name']) {
    await assert.rejects(remote.push(name, source));
    await assert.rejects(remote.remove(name));
    hash.clear();
    hash.set(name, source);
    await assert.rejects(remote.pull(dir), /name/);
  }
  assert.deepEqual(calls, Array(4).fill('HGETALL'));
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('incomplete or excessive index cannot trigger partial restore', async () => {
  for (const result of [null, ['incomplete'], Array(258).fill('x')]) {
    global.fetch = async () => new Response(JSON.stringify({ result }));
    await assert.rejects(remote.pull(dir), /index/);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a failed upload does not block later writes', async () => {
  const fake = global.fetch;
  global.fetch = async () => new Response(null, { status: 503 });
  await assert.rejects(remote.push('example', source), /HSET failed/);
  global.fetch = fake;
  assert.equal(await remote.push('example', source), true);
});
