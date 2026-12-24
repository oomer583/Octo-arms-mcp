'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const gate = require('../lib/gate');
const notify = require('../lib/notify');
const statusTool = require('../arms/approval').tools[0];

const start = Date.UTC(2026, 0, 10);
const iso = ms => new Date(ms).toISOString();

function fixture(t) {
  // All environment values and actions in this test worker are synthetic. Stub the
  // complete notifier; it must never attempt an HTTP request, regardless of config.
  process.env.OCTO_ARMS_APPROVE_SECRET = 'human-fixture'.repeat(4);
  process.env.OCTO_ARMS_SECRET = 'model-fixture'.repeat(4);
  process.env.OCTO_ARMS_APPROVAL_TTL_MIN = '1';
  let now = start;
  t.mock.method(Date, 'now', () => now);
  const notifications = t.mock.method(notify, 'approvalNeeded', async () => {});
  function propose(run) {
    const receipt = gate.propose('example_note', { text: 'fixture' }, run);
    return { id: receipt.match(/id ([0-9a-f]{8})/)[1], receipt };
  }
  return { at: ms => { now = start + ms; }, propose, notifications };
}

test('read-only tool follows one receipt from pending through a long running action to done', async t => {
  const f = fixture(t);
  let finish;
  let calls = 0;
  const { id, receipt } = f.propose(() => {
    ++calls;
    return new Promise(resolve => { finish = resolve; });
  });
  const status = async () => JSON.parse(await statusTool.handler({ id }));
  assert.match(receipt, /NOT EXECUTED/);
  assert.ok(receipt.includes(iso(start + 60_000)));
  assert.deepEqual(await status(), {
    state: 'pending', summary: 'example_note {"text":"fixture"}', createdAt: iso(start), expires: iso(start + 60_000)
  });
  assert.equal(calls, 0);
  assert.equal(f.notifications.mock.callCount(), 1);

  f.at(1000);
  const decision = gate.decide(id, true);
  f.at(61_000);
  const running = await status();
  assert.equal(running.state, 'running');
  assert.equal(running.startedAt, iso(start + 1000));
  assert.equal(running.endedAt, undefined);
  assert.equal((await gate.decide(id, true)).ok, false);
  finish('saved');
  assert.deepEqual(await decision, { ok: true, state: 'done', result: 'saved' });
  assert.deepEqual(await status(), { ...running, state: 'done', endedAt: iso(start + 61_000), result: 'saved' });
  assert.equal(calls, 1);
  f.at(61_000 + 3_600_000);
  assert.deepEqual(await status(), { state: 'unknown' });
});

test('review deadline is exclusive; late polling cannot extend the retention window', async t => {
  const f = fixture(t);
  let calls = 0;
  const { id } = f.propose(() => ++calls);
  f.at(59_999);
  assert.equal(gate.status(id).state, 'pending');
  f.at(60_000);
  assert.equal((await gate.decide(id, true)).ok, false);
  f.at(120_000);
  const expired = gate.status(id);
  assert.equal(expired.state, 'expired');
  assert.equal(expired.endedAt, iso(start + 60_000));
  assert.equal(expired.startedAt, undefined);
  f.at(60_000 + 3_600_000);
  assert.deepEqual(gate.status(id), { state: 'unknown' });
  assert.equal(calls, 0);
});

test('denied requests never start; rejected actions always settle, even without an Error object', async t => {
  const f = fixture(t);
  let calls = 0;
  const denied = f.propose(() => ++calls);
  const failed = f.propose(async () => { ++calls; return Promise.reject(null); });
  f.at(500);
  assert.deepEqual(await gate.decide(denied.id, false), { ok: true, state: 'denied' });
  assert.equal(gate.status(denied.id).endedAt, iso(start + 500));
  assert.equal(gate.status(denied.id).startedAt, undefined);
  assert.equal((await gate.decide(failed.id, true)).state, 'failed');
  const result = gate.status(failed.id);
  assert.equal(result.startedAt, iso(start + 500));
  assert.equal(result.endedAt, iso(start + 500));
  assert.equal(result.result, 'Error: Action failed');
  assert.equal(calls, 1);
});

test('an invalid review deadline never issues a receipt or a notification', t => {
  const f = fixture(t);
  for (const invalid of ['0', '-1', 'not a duration', 'Infinity', '1e300']) {
    process.env.OCTO_ARMS_APPROVAL_TTL_MIN = invalid;
    assert.throws(() => f.propose(() => {}), /valid future deadline/);
  }
  assert.equal(f.notifications.mock.callCount(), 0);
});
