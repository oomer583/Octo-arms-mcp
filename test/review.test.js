'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const review = require('../lib/review');

let gate;
beforeEach(() => {
  // Tests use no real secrets or notification channels.
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('OCTO_ARMS_')) delete process.env[key];
  }
  process.env.OCTO_ARMS_SECRET = crypto.randomBytes(32).toString('hex');
  process.env.OCTO_ARMS_APPROVE_SECRET = crypto.randomBytes(32).toString('hex');
  delete require.cache[require.resolve('../lib/gate')];
  gate = require('../lib/gate');
});

function request(run, onDiscard) {
  const receipt = gate.propose('sample', { note: 'private sample' }, run, onDiscard);
  return receipt.match(/id ([0-9a-f]{8})/)[1];
}

test('gate closes for absent, short or repeated secrets and releases resources', () => {
  let released = 0;
  for (const secret of ['', 'short', process.env.OCTO_ARMS_SECRET]) {
    process.env.OCTO_ARMS_APPROVE_SECRET = secret;
    assert.throws(() => request(() => 'done', () => released++), /not configured/);
  }
  assert.equal(released, 3);
  assert.deepEqual(gate.list(), []);
});

test('denial discards once and forgets the review contents and token', async () => {
  let released = 0;
  const id = request(() => 'done', () => released++);
  const token = gate.reviewToken(id);
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(gate.detail(id).args.note, 'private sample');
  for (const visible of [gate.list(), gate.status(id)]) {
    assert.doesNotMatch(JSON.stringify(visible), /private sample/);
    assert.ok(!JSON.stringify(visible).includes(token));
  }
  assert.equal((await gate.decide(id, false)).state, 'denied');
  assert.equal((await gate.decide(id, false)).ok, false);
  assert.equal(gate.reviewToken(id), undefined);
  assert.equal(gate.detail(id).args, undefined);
  assert.equal(released, 1);
});

test('duplicate approval cannot run a pending action twice', async () => {
  let calls = 0;
  let complete;
  const id = request(() => new Promise(resolve => { calls++; complete = resolve; }));
  const first = gate.decide(id, true);
  assert.equal(gate.status(id).state, 'running');
  assert.equal(gate.reviewToken(id), undefined);
  assert.equal((await gate.decide(id, true)).ok, false);
  assert.equal((await gate.decide(id, false)).ok, false);
  complete('finished');
  assert.equal((await first).state, 'done');
  assert.equal(gate.status(id).result, 'finished');
  assert.equal(calls, 1);
});

test('an action failure is never shown as successful approval', async () => {
  let released = 0;
  const id = request(() => { throw new Error('Fixture failed'); }, () => released++);
  const out = await gate.decide(id, true);
  assert.equal(out.state, 'failed');
  const page = review.outcomePage(id, out);
  assert.match(page, /Action failed/);
  assert.doesNotMatch(page, /Approved/);
  assert.equal(released, 1);
  assert.equal((await gate.decide(id, true)).ok, false);
});

test('expiry releases resources while the server is idle', async () => {
  process.env.OCTO_ARMS_APPROVAL_TTL_MIN = '0.0001';
  let released = 0;
  const id = request(() => 'done', () => released++);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(released, 1);
  assert.equal(gate.status(id).state, 'expired');
  assert.equal((await gate.decide(id, true)).ok, false);
});

test('a full queue releases the declined proposal and accepts the next one after denial', async () => {
  let released = 0;
  const ids = Array.from({ length: 50 }, () => request(() => 'done'));
  assert.throws(() => request(() => 'done', () => released++), /Too many/);
  assert.equal(released, 1);
  await gate.decide(ids[0], false);
  assert.ok(request(() => 'done'));
  assert.equal(gate.list().length, 50);
});

test('recipe review displays the intended operation, example, output and digest', () => {
  const args = {
    name: 'arm_pack', steps: ['trim', 'unique', 'sort', 'checklist'],
    example: ' gear <A> \nplate & pin', output: '- [ ] gear <A>\n- [ ] plate & pin',
    sha256: 'a'.repeat(64),
  };
  const page = review.reviewPage('deadbeef', {
    tool: 'recipe_propose', args, state: 'pending', expires: new Date().toISOString(),
  }, 'test-token');
  assert.match(page, /Install arm_pack\?/);
  assert.match(page, /Remove duplicates/);
  assert.match(page, /gear &lt;A&gt;/);
  assert.match(page, /- \[ \] plate &amp; pin/);
  assert.ok(page.includes(args.sha256));
  assert.match(page, /method="post" action="\/review\/deadbeef"/);
  assert.doesNotMatch(page, /<script|<A>/);
});
