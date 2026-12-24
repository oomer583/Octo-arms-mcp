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
  calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, opts, body: opts && opts.body ? JSON.parse(opts.body) : null });
    return { ok: true, status: 200, json: async () => ({}) };
  };
});

afterEach(() => { global.fetch = realFetch; delete process.env.OCTO_ARMS_DISCORD_WEBHOOK_URL; delete process.env.OCTO_ARMS_TELEGRAM_BOT_TOKEN; delete process.env.OCTO_ARMS_TELEGRAM_CHAT_ID; delete process.env.OCTO_ARMS_WEBHOOK_URL; });

test('neither Discord nor Telegram configured: approvalNeeded makes no network calls', async () => {
  await notify.approvalNeeded('id1', 'feature_propose', 'summary', {});
  assert.strictEqual(calls.length, 0);
});

test('Discord configured: posts content with approve/deny links wrapped in <...>, review bare', async () => {
  process.env.OCTO_ARMS_DISCORD_WEBHOOK_URL = 'https://discord.com/api/webhooks/123/abc';
  process.env.OCTO_ARMS_PUBLIC_URL = 'https://example.test';
  process.env.OCTO_ARMS_APPROVE_SECRET = 'a'.repeat(32);
  try {
    await notify.approvalNeeded('deadbeef', 'feature_propose', 'summary', { description: 'does a thing' });
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].url, 'https://discord.com/api/webhooks/123/abc');
    const content = calls[0].body.content;
    assert.match(content, /feature_propose is waiting for approval/);
    assert.match(content, /Review: https:\/\/example\.test\/approve\/a+\/deadbeef\n/);
    assert.match(content, /Approve: <https:\/\/example\.test\/approve\/a+\/deadbeef\/yes>/);
    assert.match(content, /Deny: <https:\/\/example\.test\/approve\/a+\/deadbeef\/no>/);
  } finally {
    delete process.env.OCTO_ARMS_PUBLIC_URL;
    delete process.env.OCTO_ARMS_APPROVE_SECRET;
  }
});

test('a non-Discord URL in OCTO_ARMS_DISCORD_WEBHOOK_URL is ignored (no call)', async () => {
  process.env.OCTO_ARMS_DISCORD_WEBHOOK_URL = 'https://evil.example.com/steal';
  await notify.approvalNeeded('id2', 'feature_propose', 'summary', {});
  assert.strictEqual(calls.length, 0);
});

test('Telegram configured: posts chat_id, text, and disables link preview', async () => {
  process.env.OCTO_ARMS_TELEGRAM_BOT_TOKEN = 'TESTTOKEN';
  process.env.OCTO_ARMS_TELEGRAM_CHAT_ID = '999';
  await notify.approvalNeeded('cafef00d', 'toolbox_update', 'summary', { description: 'updates deno' });
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].url, 'https://api.telegram.org/botTESTTOKEN/sendMessage');
  assert.strictEqual(calls[0].body.chat_id, '999');
  assert.strictEqual(calls[0].body.disable_web_page_preview, true);
  assert.match(calls[0].body.text, /toolbox_update is waiting for approval/);
});

test('Telegram with only one of token/chat_id set does nothing', async () => {
  process.env.OCTO_ARMS_TELEGRAM_BOT_TOKEN = 'TESTTOKEN';
  await notify.approvalNeeded('id3', 'feature_propose', 'summary', {});
  assert.strictEqual(calls.length, 0);
});

test('both Discord and Telegram configured at once: both fire, independently', async () => {
  process.env.OCTO_ARMS_DISCORD_WEBHOOK_URL = 'https://discord.com/api/webhooks/1/2';
  process.env.OCTO_ARMS_TELEGRAM_BOT_TOKEN = 'T';
  process.env.OCTO_ARMS_TELEGRAM_CHAT_ID = '1';
  process.env.OCTO_ARMS_WEBHOOK_URL = ''; // generic channel stays off
  await notify.approvalNeeded('id4', 'feature_propose', 'summary', {});
  assert.strictEqual(calls.length, 2);
  const urls = calls.map((c) => c.url).sort();
  assert.deepStrictEqual(urls, ['https://api.telegram.org/botT/sendMessage', 'https://discord.com/api/webhooks/1/2']);
});

test('a very long note is truncated, not silently dropped, for both channels', async () => {
  process.env.OCTO_ARMS_DISCORD_WEBHOOK_URL = 'https://discord.com/api/webhooks/1/2';
  process.env.OCTO_ARMS_TELEGRAM_BOT_TOKEN = 'T';
  process.env.OCTO_ARMS_TELEGRAM_CHAT_ID = '1';
  const touches = Array.from({ length: 400 }, (_, i) => 'line ' + i + ': reaches out to host-' + i + '.example.com');
  await notify.approvalNeeded('id5', 'feature_propose', 'summary', { touches });
  const discordCall = calls.find((c) => c.url.includes('discord.com'));
  const telegramCall = calls.find((c) => c.url.includes('telegram.org'));
  assert.ok(discordCall.body.content.length <= 1900 + 20);
  assert.match(discordCall.body.content, /truncated/);
  assert.ok(telegramCall.body.text.length <= 3900 + 20);
  assert.match(telegramCall.body.text, /truncated/);
});

// Confirm-mode notices must not describe a read-only link as an immediate decision.
test('confirm-mode notifications describe review links, with no decision on opening', async () => {
  const vars = { OCTO_ARMS_APPROVAL_LINK_MODE: 'confirm', OCTO_ARMS_PUBLIC_URL: 'https://example.test',
    OCTO_ARMS_APPROVE_SECRET: 'a'.repeat(32), OCTO_ARMS_DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/2',
    OCTO_ARMS_TELEGRAM_BOT_TOKEN: 'T', OCTO_ARMS_TELEGRAM_CHAT_ID: '1', OCTO_ARMS_WEBHOOK_URL: 'https://example.test/relay' };
  const previous = Object.fromEntries(Object.keys(vars).map(k=>[k,process.env[k]]));
  Object.assign(process.env, vars);
  try {
    await notify.approvalNeeded('deadbeef', 'recipe_propose', 'summary', {});
    assert.equal(calls.length, 3);
    const discord=calls.find(x=>x.url.includes('discord.com')).body.content;
    const telegram=calls.find(x=>x.url.includes('telegram.org')).body.text;
    const generic=calls.find(x=>x.url.endsWith('/relay')).body.payload;
    for (const body of [discord, telegram]) { assert.match(body,/Review to approve:/); assert.match(body,/Review to deny:/); assert.match(body,/Opening a link only opens review/); }
    assert.match(generic.note,/Opening a link only opens review/);
    assert.match(generic.approve_url,/\/deadbeef\/yes$/);
  } finally { for (const [key,value] of Object.entries(previous)) { if (value===undefined) delete process.env[key]; else process.env[key]=value; } }
});
