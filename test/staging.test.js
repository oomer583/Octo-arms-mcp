'use strict';
// Exercise the actual proposal handler and approval gate in a temporary
// project. No contact with notification providers or remote stores.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let root, gate, propose, file;
beforeEach(() => {
  delete process.env.OCTO_ARMS_ARMS;
  delete process.env.OCTO_ARMS_APPROVAL_TTL_MIN;
  process.env.OCTO_ARMS_TRUSTED_JS = '1';
  process.env.OCTO_ARMS_APPROVE_SECRET = randomBytes(32).toString('hex');
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-staging-'));
  file = path.join(root, 'arms/bell.js');
  for (const dir of ['arms', 'lib']) fs.mkdirSync(path.join(root, dir));
  for (const mod of ['arms/selfdev', 'lib/gate', 'lib/selfdev', 'lib/upstash']) {
    fs.copyFileSync(require.resolve('../' + mod), path.join(root, mod + '.js'));
  }
  fs.writeFileSync(path.join(root, 'lib/notify.js'), 'exports.approvalNeeded = async () => {};');
  fs.writeFileSync(path.join(root, 'lib/remotearms.js'), 'exports.configured = () => false;');
  fs.writeFileSync(path.join(root, 'server.js'), "exports.reloadArms = () => require('./arms/bell').tools.length;");
  gate = require(path.join(root, 'lib/gate'));
  propose = require(path.join(root, 'arms/selfdev')).tools.find(t => t.name === 'feature_propose').handler;
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const proposal = {
  name: 'bell', description: 'Show a reminder.', usage_note: 'Use for practice.',
  code: "module.exports = { tools: [{ name: 'bell', description: 'Show a reminder.', inputSchema: { type: 'object' }, handler: () => 'Time!' }] };",
};

async function queue(args = proposal) {
  const receipt = await propose(args);
  assert.match(receipt, /NOT EXECUTED/);
  return receipt.match(/id ([0-9a-f]+)/)[1];
}

test('trusted JS is opt-in and requires the review metadata', async () => {
  delete process.env.OCTO_ARMS_TRUSTED_JS;
  await assert.rejects(queue(), /disabled/);
  process.env.OCTO_ARMS_TRUSTED_JS = '1';
  await assert.rejects(queue({ ...proposal, usage_note: '' }), /usage_note/);
  await assert.rejects(queue({ ...proposal, description: 1 }), /description/);
  await assert.rejects(queue({ ...proposal, description: 'Ambiguous \u202etext' }), /valid UTF-8/);
  assert.deepEqual(gate.list(), []);
  assert.ok(!fs.existsSync(file));
});

test('source stays private and inert until approved, then matches the review digest', async () => {
  const code = "// Chime ♬\n" + proposal.code;
  const id = await queue({ ...proposal, code });
  const { args } = gate.detail(id);
  assert.equal(args.code, code);
  assert.throws(() => { args.code = 'changed'; }, TypeError);
  assert.equal(args.sha256, createHash('sha256').update(code).digest('hex'));
  assert.match(args.review, /Syntax checked only/);
  assert.doesNotMatch(JSON.stringify(gate.status(id)), /Chime|practice|module.exports/);
  assert.ok(!fs.existsSync(file));
  assert.equal((await gate.decide(id, true)).state, 'done');
  assert.equal(fs.readFileSync(file, 'utf8'), code);
  assert.equal(gate.detail(id).args, undefined);
  assert.equal((await gate.decide(id, true)).ok, false);
});

test('a top-level marker runs only on approval, never during scanning or denial', async () => {
  const marker = path.join(root, 'loaded.txt');
  const code = "require('node:fs').writeFileSync(" + JSON.stringify(marker) + ", 'loaded');\n" + proposal.code;
  const id = await queue({ ...proposal, code });
  await assert.rejects(queue(), /already pending/);
  assert.equal((await gate.decide(id, false)).state, 'denied');
  assert.ok(!fs.existsSync(marker));
  assert.ok(!fs.existsSync(file));
  const second = await queue({ ...proposal, code });
  assert.ok(!fs.existsSync(marker));
  assert.equal((await gate.decide(second, true)).state, 'done');
  assert.equal(fs.readFileSync(marker, 'utf8'), 'loaded');
});

test('gate refusal and expiration both release the reserved name', async () => {
  delete process.env.OCTO_ARMS_APPROVE_SECRET;
  await assert.rejects(queue(), /not configured/);
  process.env.OCTO_ARMS_APPROVE_SECRET = randomBytes(32).toString('hex');
  process.env.OCTO_ARMS_APPROVAL_TTL_MIN = '0.00001';
  const id = await queue();
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(gate.status(id).state, 'expired');
  delete process.env.OCTO_ARMS_APPROVAL_TTL_MIN;
  const replacement = await queue();
  assert.equal((await gate.decide(id, true)).ok, false);
  assert.equal((await gate.decide(replacement, false)).state, 'denied');
  assert.ok(!fs.existsSync(file));
});

test('a failed import leaves no installation or usage note and permits a correction', async () => {
  const id = await queue({ ...proposal, code: "throw new Error('fixture');\n" + proposal.code });
  assert.equal((await gate.decide(id, true)).state, 'failed');
  assert.ok(!fs.existsSync(file));
  assert.ok(!fs.existsSync(path.join(root, 'docs/arms-skill.md')));
  assert.equal((await gate.decide(await queue(), true)).state, 'done');
});

test('note failure reports the actual installed state without asking for another approval', async () => {
  fs.writeFileSync(path.join(root, 'docs'), 'fixture');
  const result = await gate.decide(await queue(), true);
  assert.equal(result.state, 'done');
  assert.match(result.result, /note could not be saved/);
  assert.ok(fs.existsSync(file));
});
