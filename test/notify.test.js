'use strict';
// Tests lib/notify.js's direct Discord/Telegram channels. These read process.env fresh
// on every call (no module-load-time caching), so tests just set/restore env vars around
// each call - no require.cache dance needed, unlike remotemem/remotearms.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const notify = require('../lib/notify');

const realFetch = global.fetch;
let calls;

beforeEach(() => {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('OCTO_ARMS_')) delete process.env[key];
  }
  calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, opts, body: opts && opts.body ? JSON.parse(opts.body) : null });
    return { ok: true, status: 200, json: async () => ({}) };
  };
});

afterEach(() => { global.fetch = realFetch; });

test('neither Discord nor Telegram configured: approvalNeeded makes no network calls', async () => {
  await notify.approvalNeeded('id1', 'feature_propose');
  assert.strictEqual(calls.length, 0);
});

test('Discord only posts a credential-free review URL with previews and mentions disabled', async () => {
  process.env.OCTO_ARMS_DISCORD_WEBHOOK_URL = 'https://discord.com/api/webhooks/123/abc';
  process.env.OCTO_ARMS_PUBLIC_URL = 'https://example.test/';
  process.env.OCTO_ARMS_APPROVE_SECRET = 'a'.repeat(32);
  await notify.approvalNeeded('deadbeef', 'feature_propose');
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].url, 'https://discord.com/api/webhooks/123/abc');
  const { content, allowed_mentions, flags } = calls[0].body;
  assert.match(content, /feature_propose is waiting for approval/);
  assert.ok(content.endsWith('https://example.test/review/deadbeef'));
  assert.ok(!content.includes(process.env.OCTO_ARMS_APPROVE_SECRET));
  assert.deepStrictEqual(allowed_mentions.parse, []);
  assert.strictEqual(flags, 4);
});

test('a non-Discord URL in OCTO_ARMS_DISCORD_WEBHOOK_URL is ignored (no call)', async () => {
  process.env.OCTO_ARMS_DISCORD_WEBHOOK_URL = 'https://evil.example.com/steal';
  await notify.approvalNeeded('id2', 'feature_propose');
  assert.strictEqual(calls.length, 0);
});

test('Telegram configured: posts chat_id, text, and disables link preview', async () => {
  process.env.OCTO_ARMS_TELEGRAM_BOT_TOKEN = 'TESTTOKEN';
  process.env.OCTO_ARMS_TELEGRAM_CHAT_ID = '999';
  await notify.approvalNeeded('cafef00d', 'toolbox_update');
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].url, 'https://api.telegram.org/botTESTTOKEN/sendMessage');
  assert.strictEqual(calls[0].body.chat_id, '999');
  assert.strictEqual(calls[0].body.disable_web_page_preview, true);
  assert.match(calls[0].body.text, /toolbox_update is waiting for approval/);
});

test('Telegram with only one of token/chat_id set does nothing', async () => {
  process.env.OCTO_ARMS_TELEGRAM_BOT_TOKEN = 'TESTTOKEN';
  await notify.approvalNeeded('id3', 'feature_propose');
  assert.strictEqual(calls.length, 0);
});

test('both Discord and Telegram configured at once: both fire, independently', async () => {
  process.env.OCTO_ARMS_DISCORD_WEBHOOK_URL = 'https://discord.com/api/webhooks/1/2';
  process.env.OCTO_ARMS_TELEGRAM_BOT_TOKEN = 'T';
  process.env.OCTO_ARMS_TELEGRAM_CHAT_ID = '1';
  process.env.OCTO_ARMS_WEBHOOK_URL = ''; // generic channel stays off
  await notify.approvalNeeded('id4', 'feature_propose');
  assert.strictEqual(calls.length, 2);
  const urls = calls.map((c) => c.url).sort();
  assert.deepStrictEqual(urls, ['https://api.telegram.org/botT/sendMessage', 'https://discord.com/api/webhooks/1/2']);
});

test('no provider gets the request body or credentials in the notification', async () => {
  process.env.OCTO_ARMS_DISCORD_WEBHOOK_URL = 'https://discord.com/api/webhooks/1/2';
  process.env.OCTO_ARMS_TELEGRAM_BOT_TOKEN = 'T';
  process.env.OCTO_ARMS_TELEGRAM_CHAT_ID = '1';
  process.env.OCTO_ARMS_WEBHOOK_URL = 'https://example.test/webhook';
  process.env.OCTO_ARMS_APPROVE_SECRET = 'a'.repeat(32);
  process.env.OCTO_ARMS_PUBLIC_URL = 'https://example.test';
  await notify.approvalNeeded('deadbeef', 'feature_propose', 'private summary', {
    code: 'module.exports = {}', description: 'private description', usage_note: 'private note',
  });
  assert.strictEqual(calls.length, 3);
  for (const { body } of calls) {
    const payload = JSON.stringify(body);
    assert.doesNotMatch(payload, /private|module.exports|approve_url|deny_url/);
    assert.ok(!payload.includes(process.env.OCTO_ARMS_APPROVE_SECRET));
    assert.ok(payload.includes('https://example.test/review/deadbeef'));
  }
});

test('review links require an HTTPS origin or local HTTP server', () => {
  for (const origin of ['', 'unconfigured', 'http://example.test', 'https://example.test/path',
    'https://example.test?key=fixture', 'https://username@example.test', 'https://example.test/#fragment']) {
    process.env.OCTO_ARMS_PUBLIC_URL = origin;
    assert.deepStrictEqual(notify.buildUrls('deadbeef'), {});
  }
  process.env.OCTO_ARMS_PUBLIC_URL = 'http://127.0.0.1:3333';
  assert.deepStrictEqual(notify.buildUrls('deadbeef'), { review_url: 'http://127.0.0.1:3333/review/deadbeef' });
});
