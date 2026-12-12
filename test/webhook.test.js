'use strict';
// Unit tests for arms/webhook.js's multi-target logic (targets()/pickTarget()), with no
// server needed - these are pure functions over process.env.
const { test, after } = require('node:test');
const assert = require('node:assert');

const WEBHOOK_ENV_RE = /^OCTO_ARMS_WEBHOOK_(URL|TOKEN)(_[A-Z0-9_]+)?$/;

function resetEnv() {
  for (const key of Object.keys(process.env)) {
    if (WEBHOOK_ENV_RE.test(key)) delete process.env[key];
  }
  delete require.cache[require.resolve('../arms/webhook')];
  return require('../arms/webhook');
}

test('webhook targets: nothing configured means no targets and pickTarget throws', () => {
  const webhook = resetEnv();
  assert.strictEqual(webhook.targets().size, 0);
  assert.throws(() => webhook.pickTarget(undefined), /No webhook target is configured/);
});

test('webhook targets: a single OCTO_ARMS_WEBHOOK_URL becomes target "default", usable with no target given', () => {
  const webhook = resetEnv();
  process.env.OCTO_ARMS_WEBHOOK_URL = 'https://example.com/hook';
  process.env.OCTO_ARMS_WEBHOOK_TOKEN = 's3cr3t';
  const all = webhook.targets();
  assert.deepStrictEqual([...all.keys()], ['default']);
  const t = webhook.pickTarget(undefined);
  assert.strictEqual(t.name, 'default');
  assert.strictEqual(t.url, 'https://example.com/hook');
  assert.strictEqual(t.token, 's3cr3t');
});

test('webhook targets: OCTO_ARMS_WEBHOOK_URL_<NAME> registers a named target, lowercased', () => {
  const webhook = resetEnv();
  process.env.OCTO_ARMS_WEBHOOK_URL_TELEGRAM = 'https://n8n.example.com/webhook/telegram';
  process.env.OCTO_ARMS_WEBHOOK_TOKEN_TELEGRAM = 'tg-token';
  const all = webhook.targets();
  assert.deepStrictEqual([...all.keys()], ['telegram']);
  const t = webhook.pickTarget('TELEGRAM'); // case-insensitive
  assert.strictEqual(t.name, 'telegram');
  assert.strictEqual(t.url, 'https://n8n.example.com/webhook/telegram');
  assert.strictEqual(t.token, 'tg-token');
});

test('webhook targets: with more than one configured, an unspecified target is an error that lists the names', () => {
  const webhook = resetEnv();
  process.env.OCTO_ARMS_WEBHOOK_URL_TELEGRAM = 'https://n8n.example.com/webhook/telegram';
  process.env.OCTO_ARMS_WEBHOOK_URL_INSTAGRAM = 'https://n8n.example.com/webhook/instagram';
  assert.throws(() => webhook.pickTarget(undefined), /more than one webhook target.*telegram.*instagram|more than one webhook target.*instagram.*telegram/is);
  // naming one explicitly still works
  const t = webhook.pickTarget('instagram');
  assert.strictEqual(t.url, 'https://n8n.example.com/webhook/instagram');
});

test('webhook targets: an unknown target name is rejected, and lists what is actually configured', () => {
  const webhook = resetEnv();
  process.env.OCTO_ARMS_WEBHOOK_URL_TELEGRAM = 'https://n8n.example.com/webhook/telegram';
  assert.throws(() => webhook.pickTarget('whatsapp'), /No webhook target named "whatsapp".*telegram/);
});

test('webhook targets: a malformed target name is rejected before any lookup', () => {
  const webhook = resetEnv();
  process.env.OCTO_ARMS_WEBHOOK_URL_TELEGRAM = 'https://n8n.example.com/webhook/telegram';
  assert.throws(() => webhook.pickTarget('not a valid name!'), /Invalid target name/);
});

test('webhook targets: an env var with a non-http(s) value is ignored, not registered as a target', () => {
  const webhook = resetEnv();
  process.env.OCTO_ARMS_WEBHOOK_URL_BROKEN = 'not-a-url';
  assert.strictEqual(webhook.targets().size, 0);
});

after(() => resetEnv());
