'use strict';

// A small local story using production tool handlers, not a second server or UI.
// Do not import project modules before isolating their environment: several
// optional remote stores read their configuration when a module first loads.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

async function walkthrough(root) {
  for (const key of Object.keys(process.env)) {
    if (/^(OCTO_ARMS_|UPSTASH_)/i.test(key)) delete process.env[key];
  }
  Object.assign(process.env, {
    OCTO_ARMS_MEMORY_FILE: path.join(root, 'graph.json'),
    OCTO_ARMS_RECIPE_DIR: path.join(root, 'recipes'),
    OCTO_ARMS_APPROVE_SECRET: randomBytes(24).toString('hex'),
    OCTO_ARMS_SECRET: randomBytes(24).toString('hex'),
  });
  let fetchAttempts = 0;
  globalThis.fetch = async () => {
    fetchAttempts++;
    throw new Error('This walkthrough must not make network requests.');
  };

  const memory = require('../arms/memory').tools;
  const approval = require('../arms/approval').tools;
  const recipes = require('../lib/recipes');
  const gate = require('../lib/gate');
  let installed = recipes.loadTools();
  const tools = [...memory, ...approval, ...recipes.build(() => { installed = recipes.loadTools(); })];
  const call = (name, args) => {
    const tool = [...tools, ...installed].find(t => t.name === name);
    assert.ok(tool, 'Expected tool: ' + name);
    return tool.handler(args);
  };
  const steps = ['trim', 'unique', 'checklist'];
  const present = () => recipes.loadTools().some(t => t.name === 'arm_pack_list');

  // The fictional operator explicitly wants these two notes saved.
  const project = await call('memory_save', {
    type: 'project', title: 'Lantern workshop', summary: 'Build a lamp for the open evening.',
  });
  const projectId = /^Saved: (m\d+) /.exec(project)?.[1];
  assert.ok(projectId);
  const decision = await call('memory_save', {
    type: 'decision', title: 'Packing rule', summary: 'Trim spaces, keep each item once, and use checkboxes.',
    links: [{ target: projectId, relation: 'used for' }],
  });
  const decisionId = /^Saved: (m\d+) /.exec(decision)?.[1];
  assert.ok(decisionId);
  const found = JSON.parse(await call('memory_recall', { query: 'Lantern', expand: true }));
  assert.deepEqual(found.results.map(row => row.id), [projectId, decisionId]);
  const linked = found.results[1];
  assert.deepEqual(linked.via, { from: decisionId, to: projectId, relation: 'used for' });
  console.log('1  RECALL    %s [%s] <- %s [%s] (%s)', found.results[0].title, projectId, linked.title, decisionId, linked.via.relation);
  console.log('             %s', linked.summary);

  // Two inventory notes, not two spellings of the same title.
  const day = await call('memory_save', { type: 'note', title: 'দিন', summary: 'Workshop day: Saturday.' });
  const donation = await call('memory_save', { type: 'note', title: 'দান', summary: 'Donation: two lamps.' });
  const donationId = /^Saved: (m\d+) /.exec(donation)?.[1];
  assert.match(day, /^Saved:/);
  assert.ok(donationId, 'Distinct Assamese titles must not collide');
  const donationRows = JSON.parse(await call('memory_recall', { query: 'দান', expand: false })).results;
  assert.deepEqual(donationRows.map(row => row.id), [donationId]);
  console.log('             দিন (day) and দান (donation) both saved. “দান” recalls %s only.', donationId);

  const first = { input: 'Servo\nBattery\nServo', output: '- [ ] Servo\n- [ ] Battery' };
  const examples = [first];
  const spec = { name: 'pack_list', examples };
  const preview = () => JSON.parse(call('recipe_preview', { examples }));
  const ambiguous = preview();
  assert.ok(ambiguous.candidates.length > 1 && ambiguous.question);
  assert.throws(() => call('recipe_propose', spec), /ambiguous/i);
  assert.deepEqual(gate.list(), []);
  assert.equal(present(), false);
  // A misplaced numbered list contradicts the checklist. Neither example
  // alone is invalid. The user, not the tool, chooses which one to correct.
  const wrongPrefix = { input: 'Fuse', output: '1. Fuse' };
  const conflict = JSON.parse(call('recipe_preview', { examples: [first, wrongPrefix] }));
  assert.deepEqual(conflict.candidates, []);
  assert.deepEqual(conflict.diagnosis?.conflicts, [{ exampleNumbers: [1, 2], kind: 'inconsistent_examples' }]);
  assert.deepEqual(conflict.diagnosis.repairs.map(r => r.revisit), [[1], [2]]);
  assert.throws(() => call('recipe_propose', { ...spec, examples: [first, wrongPrefix] }), /no rule/i);
  assert.deepEqual(gate.list(), []);
  console.log('2  CLARIFY   Checkbox example #1 and numbered example #2 conflict. Revisit either; nothing queued.');
  // The fixture explicitly replaces example #2 with its corrected output
  // and an input that distinguishes trimming from preserving whitespace.
  examples.push({ input: '  Servo  \nBattery\nServo', output: first.output });
  assert.deepEqual(preview().candidates, [steps]);
  console.log('             %d possible rules with #1 alone. Correcting #2 selects %s.', ambiguous.candidates.length, steps.join(' -> '));

  const propose = () => {
    const receipt = call('recipe_propose', spec);
    const id = /\bid ([a-f0-9]+)\b/i.exec(receipt)?.[1];
    assert.ok(id, 'Expected a pending receipt');
    return id;
  };
  const status = async id => JSON.parse(await call('approval_status', { id })).state;
  const refused = propose();
  assert.equal(await status(refused), 'pending');
  assert.equal(present(), false);
  // The fixture now plays the reviewer; decide() is not an MCP tool.
  assert.equal((await gate.decide(refused, false)).state, 'denied');
  assert.equal(await status(refused), 'denied');
  assert.equal(present(), false);
  assert.equal(fs.existsSync(path.join(process.env.OCTO_ARMS_RECIPE_DIR, 'pack_list.json')), false);
  console.log('3  DENY      Pending -> denied. No recipe file; arm_pack_list is not installed.');

  const accepted = propose();
  assert.equal(await status(accepted), 'pending');
  assert.equal(present(), false);
  assert.deepEqual(gate.detail(accepted).args.steps, steps);
  assert.equal((await gate.decide(accepted, true)).state, 'done');
  assert.equal(await status(accepted), 'done');
  assert.equal(present(), true);
  const text = '  Lamp  \r\nFuse\r\nLamp';
  const result = await call('arm_pack_list', { text });
  assert.equal(result, '- [ ] Lamp\n- [ ] Fuse');
  assert.equal(fetchAttempts, 0);
  console.log('4  APPROVE   Fresh proposal -> approved. Unseen input: %s', JSON.stringify(text));
  console.log(result);
  console.log('PASS: distinct notes, linked evidence, diagnosed conflict, denial, approved reuse. No fetch calls.');
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-proof-'));
  try { await walkthrough(root); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
}

if (require.main === module) main().catch(error => {
  console.error('FAIL:', error.message);
  process.exitCode = 1;
});
