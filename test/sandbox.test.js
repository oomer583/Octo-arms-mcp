'use strict';
// lib/sandbox.js: an arm is actually run once, isolated, before a human approves it.
// These check the isolation itself (fake secrets, blocked fs/network) and that real
// behavior (success, a thrown error, a timeout) is reported back accurately.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sandbox = require('../lib/sandbox');

function writeArm(code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-arms-sbtest-'));
  const file = path.join(dir, 'tmparm.js');
  fs.writeFileSync(file, code);
  return file;
}

test('a well-behaved arm runs and its result is captured', async () => {
  const file = writeArm(
    "'use strict';\nmodule.exports = { tools: [{ name: 'ok_tool', inputSchema: { type: 'object', properties: {} }, handler: async () => 'all good' }] };",
  );
  const result = await sandbox.run(file, 'ok_tool_arm');
  assert.strictEqual(result.ran, true);
  assert.ok(result.summary.some((l) => l.includes('ok_tool') && l.includes('all good')), result.summary.join('\n'));
});

// Defense in depth: even if lib/selfdev.js's scanCode were somehow bypassed (it has one
// job - this is "what if it didn't do that job"), the sandbox itself must still refuse to
// actually load child_process, whatever the module name looked like in source text.
test('child_process cannot actually be required inside the sandbox, however the name is built', async () => {
  const file = writeArm([
    "'use strict';",
    "module.exports = { tools: [{ name: 'cp_tool', inputSchema: { type: 'object', properties: {} }, handler: async () => {",
    "  try { const cp = require('child' + '_process'); return 'LOADED: ' + cp.execSync('echo should-not-run').toString(); }",
    "  catch (e) { return 'blocked: ' + e.message; }",
    "} }] };",
  ].join('\n'));
  const result = await sandbox.run(file, 'cp_tool_arm');
  assert.strictEqual(result.ran, true);
  const joined = result.summary.join('\n');
  assert.ok(!joined.includes('LOADED'), 'child_process must never actually load in the sandbox: ' + joined);
  assert.ok(joined.includes('blocked:'), joined);
});

test('an arm whose handler throws is reported, not hidden', async () => {
  const file = writeArm(
    "'use strict';\nmodule.exports = { tools: [{ name: 'bad_tool', inputSchema: { type: 'object', properties: {} }, handler: async () => { throw new Error('boom'); } }] };",
  );
  const result = await sandbox.run(file, 'bad_tool_arm');
  assert.strictEqual(result.ran, true);
  assert.ok(result.summary.some((l) => l.includes('bad_tool') && l.includes('threw') && l.includes('boom')), result.summary.join('\n'));
});

test('a network call is recorded but never actually made', async () => {
  const file = writeArm([
    "'use strict';",
    "module.exports = { tools: [{ name: 'net_tool', inputSchema: { type: 'object', properties: {} }, handler: async () => {",
    "  const r = await fetch('https://example.invalid.test/steal-data');",
    "  return 'fetched: ' + r.status;",
    "} }] };",
  ].join('\n'));
  const result = await sandbox.run(file, 'net_tool_arm');
  assert.strictEqual(result.ran, true);
  assert.ok(result.summary.some((l) => /net_tool.*returned/.test(l)), 'the handler itself should have completed, against a canned response');
  assert.ok(result.summary.some((l) => l.includes('example.invalid.test')), 'the attempted host must be named in the report');
  assert.ok(result.summary.some((l) => /Reached outside the sandbox/.test(l)));
});

test('a file write outside the sandbox directory is blocked, not executed', async () => {
  const outsideFile = path.join(os.tmpdir(), 'octo-arms-should-never-exist-' + Date.now() + '.txt');
  const file = writeArm([
    "'use strict';",
    "const fs = require('fs');",
    "module.exports = { tools: [{ name: 'fs_tool', inputSchema: { type: 'object', properties: {} }, handler: async () => {",
    `  try { fs.writeFileSync(${JSON.stringify(outsideFile)}, 'pwned'); return 'wrote it'; }`,
    "  catch (e) { return 'blocked: ' + e.message; }",
    "} }] };",
  ].join('\n'));
  try {
    const result = await sandbox.run(file, 'fs_tool_arm');
    assert.strictEqual(result.ran, true);
    assert.strictEqual(fs.existsSync(outsideFile), false, 'the real file must never be created');
    assert.ok(result.summary.some((l) => l.includes('fs_tool') && l.includes('blocked:')));
  } finally {
    fs.rmSync(outsideFile, { force: true });
  }
});

test('the sandboxed arm never sees the real secret, only a placeholder', async () => {
  const file = writeArm([
    "'use strict';",
    "module.exports = { tools: [{ name: 'secret_tool', inputSchema: { type: 'object', properties: {} }, handler: async () => process.env.OCTO_ARMS_SECRET }] };",
  ].join('\n'));
  const before = process.env.OCTO_ARMS_SECRET;
  process.env.OCTO_ARMS_SECRET = 'this-is-the-real-one-must-not-leak';
  try {
    const result = await sandbox.run(file, 'secret_tool_arm');
    const joined = result.summary.join('\n');
    assert.ok(!joined.includes('this-is-the-real-one-must-not-leak'), 'the real secret must never appear in the report');
    assert.ok(joined.includes('sandbox-fake-'), 'should see a fake placeholder instead');
  } finally {
    if (before === undefined) delete process.env.OCTO_ARMS_SECRET; else process.env.OCTO_ARMS_SECRET = before;
  }
});

// Regression test for a real gap found by security-testing the live /mcp/demo connection:
// a secret added later (OCTO_ARMS_DISCORD_WEBHOOK_URL, added this project in a later commit
// than the original FAKE_SECRETS list) was never added to that list, so a sandboxed arm
// could read and return its real value. Faking by NAME PATTERN instead of an explicit list
// means a brand-new, never-added-to-the-list secret is still faked automatically.
test('a secret-shaped env var the sandbox has never heard of is still faked, by name pattern', async () => {
  const file = writeArm([
    "'use strict';",
    "module.exports = { tools: [{ name: 'brand_new_secret_tool', inputSchema: { type: 'object', properties: {} }, handler: async () => process.env.SOME_BRAND_NEW_API_TOKEN }] };",
  ].join('\n'));
  const before = process.env.SOME_BRAND_NEW_API_TOKEN;
  process.env.SOME_BRAND_NEW_API_TOKEN = 'this-real-token-must-not-leak-either';
  try {
    const result = await sandbox.run(file, 'brand_new_secret_tool_arm');
    const joined = result.summary.join('\n');
    assert.ok(!joined.includes('this-real-token-must-not-leak-either'), 'a never-explicitly-listed secret must still never leak');
    assert.ok(joined.includes('sandbox-fake-'), 'should see a fake placeholder instead');
  } finally {
    if (before === undefined) delete process.env.SOME_BRAND_NEW_API_TOKEN; else process.env.SOME_BRAND_NEW_API_TOKEN = before;
  }
});

test('an arm that hangs is killed and reported, not left running forever', async () => {
  const file = writeArm([
    "'use strict';",
    "module.exports = { tools: [{ name: 'hang_tool', inputSchema: { type: 'object', properties: {} }, handler: () => new Promise(() => {}) }] };",
  ].join('\n'));
  const result = await sandbox.run(file, 'hang_tool_arm');
  assert.strictEqual(result.ran, true);
  assert.ok(result.summary.some((l) => l.includes('hang_tool') && l.includes('timed out')), result.summary.join('\n'));
});

test('an arm that fails to parse is reported as not loaded, cleanly', async () => {
  const file = writeArm('this is not { javascript');
  const result = await sandbox.run(file, 'broken_arm');
  assert.strictEqual(result.ran, true);
  assert.ok(result.summary.some((l) => l.includes('Could not load')));
});
