'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { tools } = require('../arms/diagnose');
const { redact } = require('../lib/redact');
const diagnose = tools.find(t => t.name === 'diagnose_error').handler;
const log = tools.find(t => t.name === 'diagnose_log').handler;
const pasted = async text => JSON.parse(await diagnose({ text }));

async function withLogs(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-window-'));
  const previous = process.env.OCTO_ARMS_LOG_DIRS;
  process.env.OCTO_ARMS_LOG_DIRS = dir;
  try { return await run(dir); } finally {
    if (previous === undefined) delete process.env.OCTO_ARMS_LOG_DIRS;
    else process.env.OCTO_ARMS_LOG_DIRS = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the newest failure, not an obsolete earlier failure, explains both input routes', async () => {
  await withLogs(async dir => {
    const input = 'Error: fetch is not defined\n' + 'job heartbeat\n'.repeat(2400) + 'Error: EADDRINUSE';
    fs.writeFileSync(path.join(dir, 'run.log'), input);
    const inline = await pasted(input);
    const fromLog = JSON.parse(await log({ file: 'run.log' }));
    for (const r of [inline, fromLog]) {
      assert.deepEqual(r.matched.map(e => e.id), ['node-eaddrinuse']);
      assert.deepEqual(r.matched[0].signal, { pattern: 'EADDRINUSE', window_line: r.evidence_window.line_count });
      assert.equal(r.evidence_window.earlier_text_omitted, true);
      assert.equal(r.untrusted_excerpt, 'Error: EADDRINUSE');
    }
    const { log_tail, ...common } = fromLog;
    assert.deepEqual(common, inline);
    assert.equal(log_tail.split('\n').length, 40);
    assert.match(log_tail, /Error: EADDRINUSE$/);
  });
});

test('large files are read from their end and quoted credentials never reach either excerpt', async () => {
  await withLogs(async dir => {
    const body = 'older event\n'.repeat(22000) + 'authorization: Bearer fictional-short-value\n' +
      '{"authorization":"Basic pretend-credential"}\nERROR: last record\n';
    fs.writeFileSync(path.join(dir, 'service.log'), body);
    const r = JSON.parse(await log({ file: 'service.log' }));
    assert.equal(r.known, false);
    assert.equal(r.evidence_window.earlier_text_omitted, true);
    assert.match(r.log_tail, /<redacted>/);
    assert.doesNotMatch(JSON.stringify(r), /fictional-short-value|pretend-credential/);
    assert.equal(r.untrusted_excerpt, 'ERROR: last record');
  });
});

test('boundary discards only a partial leading line; no invented failure or orphan value', async () => {
  const suffix = 'Error: EADDRINUSE\n';
  const partial = await pasted('prefix' + 'x'.repeat(20000) + 'private-fragment\n' + suffix);
  assert.equal(partial.evidence_window.partial_first_line_discarded, true);
  assert.equal(partial.matched[0].signal.window_line, 1);
  assert.equal(partial.untrusted_excerpt, suffix.trimEnd());
  const exact = await pasted('stale line\n' + suffix + 'x'.repeat(20000 - suffix.length));
  assert.equal(exact.evidence_window.partial_first_line_discarded, false);
  assert.equal(exact.matched[0].signal.window_line, 1);
  const longLine = await pasted('start:' + 'z'.repeat(20000) + 'private-fragment');
  assert.equal(longLine.untrusted_excerpt, '');
  assert.equal(longLine.evidence_window.line_count, 0);
  assert.match(longLine.note, /shorter section/i);
});

test('line evidence uses the last matching line without echoing caller data', async () => {
  const r = await pasted('start\r\nError: EADDRINUSE\r\nlater eaddrinuse again\r\n');
  assert.deepEqual(r.matched[0].signal, { pattern: 'EADDRINUSE', window_line: 3 });
  assert.deepEqual(r.evidence_window, { earlier_text_omitted: false, partial_first_line_discarded: false, line_count: 3 });
  assert.deepEqual(r.versions, {});
});

test('presentation redacts before clipping and long evidence remains bounded', async () => {
  const input = 'ERROR: ' + 'word '.repeat(56) + 'user@example.test\n' + 'warning: x\n'.repeat(50);
  const r = await pasted(input);
  assert.equal(r.untrusted_excerpt.split('\n').length, 12);
  const clipped = await pasted('ERROR: ' + 'word '.repeat(57) + 'hidden.name@example.test');
  assert.ok(clipped.untrusted_excerpt.length <= 300);
  assert.doesNotMatch(clipped.untrusted_excerpt, /hidden/);
  const minified = await pasted('ERROR: EADDRINUSE ' + 'x-'.repeat(5000));
  assert.equal(minified.known, true);
  assert.equal(minified.untrusted_excerpt, '[Long line omitted from excerpt.]');
  assert.equal(redact('Authorization: Bearer small-dummy\nnext line'), 'Authorization: <redacted>\nnext line');
});

test('reject malformed arguments instead of silently listing logs or coercing a file name', async () => {
  for (const args of [undefined, null, {}, [], { text: 17 }, { text: ' \t' }])
    await assert.rejects(diagnose(args), /text is required/);
  await withLogs(async () => {
    for (const args of [null, [], { file: 4 }, { file: [] }, { file: '' }])
      await assert.rejects(log(args), /optional file path|non-empty relative path/);
    assert.deepEqual(JSON.parse(await log({})), []);
  });
});
