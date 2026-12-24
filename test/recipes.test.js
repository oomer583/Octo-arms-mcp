'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const vm = require('node:vm');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-recipe-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
for (const key of Object.keys(process.env)) if (/^(OCTO_ARMS_|UPSTASH_)/.test(key)) delete process.env[key];
process.env.OCTO_ARMS_RECIPE_DIR = root;
process.env.OCTO_ARMS_APPROVE_SECRET = crypto.randomBytes(24).toString('hex');

const gate = require('../lib/gate');
const { infer, run, validSteps } = require('../lib/synthesis');
const { build, loadTools } = require('../lib/recipes');
const api = (reload = () => {}) => Object.fromEntries(build(reload).map(t => [t.name, t.handler]));
const id = receipt => receipt.match(/id ([a-f0-9]{8})/)[1];
const multi = { input: 'Servo\nBattery\nServo', output: '- [ ] Servo\n- [ ] Battery' };
const sample = { ...multi, input: '  Servo  \nBattery\nServo' };
const spec = { name: 'pack_list', examples: [sample] };

test('an ambiguous demonstration yields a useful counterexample, never a silent install', () => {
  const { searched, candidates, question } = infer([multi]);
  assert.equal(searched, 96);
  assert.deepEqual(candidates, [['unique', 'checklist'], ['trim', 'unique', 'checklist']]);
  assert.equal(question.options.length, 2);
  for (const { output } of question.options) {
    const matches = infer([multi, { input: question.input, output }]).candidates;
    assert.equal(matches.length, 1);
    assert.equal(run(matches[0], question.input), output);
  }
  assert.throws(() => api().recipe_propose({ name: 'a', examples: [multi] }), /Ambiguous/);
  assert.throws(() => api().recipe_propose({ name: 'a', examples: [sample, { ...sample, output: 'unrelated' }] }), /No rule/);
});

test('browser and Node share results on the same demonstrations', () => {
  const context = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../lib/synthesis'), 'utf8'), context);
  for (const e of [sample, multi]) assert.equal(JSON.stringify(context.OctoSynthesis.infer([e])), JSON.stringify(infer([e])));
});

test('line operations handle Unicode, CRLF and bounds deterministically', () => {
  assert.equal(run(['trim','unique','number'], '  বট \r\n\r\nবট\nCafé'), '1. বট\n2. Café');
  assert.equal(run(['upper','unique','sort','bullets'], 'b\na\nB'), '• A\n• B');
  assert.throws(() => validSteps(['sort','trim']));
  assert.throws(() => validSteps(['custom']));
  assert.throws(() => run([], 'a'.repeat(4097)));
  assert.throws(() => run([], 'a\n'.repeat(128)));
  assert.throws(() => infer([]));
  assert.throws(() => infer([null]));
  assert.throws(() => api().recipe_propose({ ...spec, name: 'Bad Name' }));
});

test('approval binds the canonical bytes, persists no examples and supports removal', async () => {
  let count = 0;
  const a = api(() => count++);
  const pending = id(a.recipe_propose(spec));
  assert.deepEqual(loadTools(), []);
  const { args } = gate.detail(pending);
  assert.equal(args.output, sample.output);
  assert.equal(args.name, 'arm_pack_list');
  assert.equal((await gate.decide(pending, true)).state, 'done');
  const raw = fs.readFileSync(path.join(root, 'pack_list.json'));
  assert.equal(crypto.createHash('sha256').update(raw).digest('hex'), args.sha256);
  assert.ok(!raw.includes('Battery'));
  assert.equal(loadTools()[0].handler({ text: ' Wheel\nWire\nWheel' }), '- [ ] Wheel\n- [ ] Wire');
  const remove = id(a.recipe_remove({ name: 'pack_list' }));
  assert.equal((await gate.decide(remove, true)).state, 'done');
  assert.deepEqual(loadTools(), []);
  assert.equal(count, 2);
});

test('denial and registry reload failure both leave the directory empty', async () => {
  const a = api(() => { throw new Error('unavailable'); });
  const one = id(a.recipe_propose(spec));
  assert.equal((await gate.decide(one, false)).state, 'denied');
  const two = id(a.recipe_propose(spec));
  assert.equal((await gate.decide(two, true)).state, 'failed');
  assert.deepEqual(fs.readdirSync(root), []);
});

test('two pending installs cannot replace each other and changed records require a fresh review', async () => {
  const a = api();
  const first = id(a.recipe_propose(spec));
  const second = id(a.recipe_propose(spec));
  assert.equal((await gate.decide(first, true)).state, 'done');
  assert.equal((await gate.decide(second, true)).state, 'failed');
  const remove = id(a.recipe_remove(spec));
  const file = path.join(root, 'pack_list.json');
  fs.writeFileSync(file, JSON.stringify({version:1, name:'pack_list', steps:['sort']})+'\n');
  assert.equal((await gate.decide(remove, true)).state, 'failed');
  assert.equal(loadTools()[0].handler({ text:'Z\nA' }), 'A\nZ');
  fs.unlinkSync(file);
});

test('a fixed demonstration and a disambiguation probe identify every in-language rule', () => {
  const { benchmark } = require('../scripts/benchmark-recipes');
  const result = benchmark();
  assert.deepEqual(result.failures, []);
  assert.equal(result.rules, 96);
  assert.deepEqual(result.byExamples, [0, 96, 0, 0]);
  assert.equal(result.passed, 288);
});

const uppercase = { input: 'red', output: 'RED' };
const lowercase = { input: 'BLUE', output: 'blue' };
const unsupported = { input: 'red', output: 'no such rule' };

test('no-match shows actual conflict, alternatives, and never proposes a guess', () => {
  const examples = [uppercase, lowercase];
  const preview = JSON.parse(api().recipe_preview({ examples }));
  assert.deepEqual(preview.candidates, []);
  assert.equal(preview.question, null);
  assert.deepEqual(preview.diagnosis, {
    conflicts: [{ exampleNumbers: [1, 2], kind: 'inconsistent_examples' }],
    repairs: [
      { revisit: [1], rulesMatchingRest: infer([lowercase]).candidates.length },
      { revisit: [2], rulesMatchingRest: infer([uppercase]).candidates.length },
    ],
  });
  assert.equal(Object.hasOwn(infer([uppercase]), 'diagnosis'), false);
  assert.throws(() => api().recipe_propose({ name: 'no_guess', examples }), /No rule/);
  const context = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../lib/synthesis'), 'utf8'), context);
  assert.equal(JSON.stringify(context.OctoSynthesis.infer(examples)), JSON.stringify(preview));
});

test('revisiting a single conflicting pair need not fix the whole recipe', () => {
  const examples = [uppercase, lowercase, unsupported, uppercase];
  assert.deepEqual(infer(examples).diagnosis, {
    conflicts: [
      { exampleNumbers: [1, 2], kind: 'inconsistent_examples' },
      { exampleNumbers: [3], kind: 'unsupported_example' },
      { exampleNumbers: [2, 4], kind: 'inconsistent_examples' },
    ],
    repairs: [{ revisit: [2, 3], rulesMatchingRest: infer([uppercase]).candidates.length }],
  });
  assert.deepEqual(infer([unsupported]).diagnosis, {
    conflicts: [{ exampleNumbers: [1], kind: 'unsupported_example' }],
    repairs: [{ revisit: [1], rulesMatchingRest: null }],
  });
  assert.equal(JSON.stringify(infer(examples).diagnosis).includes(unsupported.output), false);
});

test('all reported conflicts are irreducible and all suggested repairs are smallest', () => {
  // Independent reference: intersect complete candidate sets from single-example
  // previews for every possible subset; no production masks or diagnosis helpers.
  const fixtures = [uppercase, lowercase, unsupported,
    { input: '  Battery\nServo\n  Battery', output: '- [ ] Battery\n- [ ] Servo' }];
  const signatures = ex => infer([ex]).candidates.map(p => JSON.stringify(p));
  const sets = fixtures.map(ex => new Set(signatures(ex)));
  const subsets = items => items.reduce((all, x) => [...all, ...all.map(s => [...s, x])], [[]]);
  for (const chosen of subsets([0, 1, 2, 3])) {
    if (!chosen.length) continue;
    const support = ids => !ids.length ? 96 : [...sets[chosen[ids[0] - 1]]]
      .filter(rule => ids.every(k => sets[chosen[k - 1]].has(rule))).length;
    const ids = chosen.map((_, i) => i + 1);
    const result = infer(chosen.map(i => fixtures[i]));
    if (support(ids)) { assert.equal(result.diagnosis, undefined); continue; }
    const possible = subsets(ids);
    const cores = possible.filter(s => !support(s) && !possible.some(t =>
      t.length < s.length && t.every(k => s.includes(k)) && !support(t)));
    const viable = possible.filter(s => support(ids.filter(k => !s.includes(k))));
    const fewest = Math.min(...viable.map(s => s.length));
    assert.deepEqual(result.diagnosis.conflicts.map(c => c.exampleNumbers), cores);
    assert.deepEqual(result.diagnosis.repairs, viable.filter(s => s.length === fewest).map(revisit => {
      const rest = ids.filter(k => !revisit.includes(k));
      return { revisit, rulesMatchingRest: rest.length ? support(rest) : null };
    }));
  }
});
