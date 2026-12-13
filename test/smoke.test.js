'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const http = require('node:http');

const SECRET = crypto.randomBytes(24).toString('hex');
const PORT = 34000 + Math.floor(Math.random() * 1000);
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-arms-'));
const LOGS = path.join(DIR, 'logs');
const OUTSIDE = path.join(DIR, 'outside.log');
fs.mkdirSync(LOGS);
const APPROVE = crypto.randomBytes(24).toString('hex');
let child;
let receiver;
const received = [];

const base = 'http://127.0.0.1:' + PORT;
let nextId = 1;

async function rpc(method, params, url = base + '/mcp/' + SECRET) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  });
  return { status: r.status, body: r.status === 200 ? await r.json() : null };
}
const call = async (name, args) => (await rpc('tools/call', { name, arguments: args })).body.result;
const text = (res) => res.content[0].text;

before(async () => {
  receiver = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => { b += c; });
    req.on('end', () => { received.push(JSON.parse(b)); res.writeHead(200); res.end('got it'); });
  });
  await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, OCTO_ARMS_SECRET: SECRET, OCTO_ARMS_PORT: String(PORT), OCTO_ARMS_APPROVE_SECRET: APPROVE, OCTO_ARMS_LOG_DIRS: LOGS, OCTO_ARMS_HOME: path.join(DIR, 'home'), OCTO_ARMS_RECIPE_DIR: path.join(DIR, 'recipes'), OCTO_ARMS_WEBHOOK_URL: 'http://127.0.0.1:' + receiver.address().port + '/hook', OCTO_ARMS_PUBLIC_URL: base, OCTO_ARMS_MEMORY_FILE: path.join(DIR, 'memory.json'), OCTO_ARMS_ENV: path.join(DIR, 'none.env') },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { if (String(d).includes('Octo-Arms ready')) resolve(); });
    child.on('exit', (c) => reject(new Error('server exited early: ' + c)));
    setTimeout(() => reject(new Error('server did not start')), 5000);
  });
});

after(() => { if (child) child.kill(); if (receiver) receiver.close(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('GET /health answers 200 with no secret needed', async () => {
  const r = await fetch(base + '/health');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(await r.text(), 'ok');
});

test('rejects wrong secret and wrong method', async () => {
  const bad = await rpc('ping', {}, base + '/mcp/' + 'x'.repeat(48));
  assert.strictEqual(bad.status, 404);
  const none = await fetch(base + '/', { method: 'POST', body: '{}' });
  assert.strictEqual(none.status, 404);
  const get = await fetch(base + '/mcp/' + SECRET, { method: 'GET' });
  assert.strictEqual(get.status, 405);
});

test('accepts a Bearer header on /mcp', async () => {
  const r = await fetch(base + '/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + SECRET },
    body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'ping' }),
  });
  assert.strictEqual(r.status, 200);
});

test('initialize and tools/list', async () => {
  const init = await rpc('initialize', {});
  assert.strictEqual(init.body.result.serverInfo.name, 'octo-arms');
  const list = await rpc('tools/list', {});
  const names = list.body.result.tools.map(t => t.name).sort();
  assert.deepStrictEqual(names, ['approval_status', 'diagnose_error', 'diagnose_log', 'feature_list', 'feature_propose', 'feature_remove', 'host_status', 'memory_delete', 'memory_get', 'memory_link', 'memory_recall', 'memory_save', 'memory_search', 'memory_update', 'recipe_preview', 'recipe_propose', 'recipe_remove', 'toolbox_rollback', 'toolbox_status', 'toolbox_update', 'webhook_send', 'webhook_targets']);
});

test('memory: save, duplicate, search, link, get, update, delete', async () => {
  const a = await call('memory_save', { type: 'project', title: 'Café app', summary: 'First idea for a cafe ordering app.', tags: ['app'] });
  assert.match(text(a), /Saved: m1 \[project\]/);
  const dup = await call('memory_save', { type: 'project', title: 'cafe APP', summary: 'duplicate' });
  assert.match(text(dup), /already exists/);
  const b = await call('memory_save', { type: 'decision', title: 'Use Node', summary: 'Decided to build it with Node.', links: [{ target: 'm1', relation: 'part of' }, { target: 'm404', relation: 'x' }] });
  assert.match(text(b), /Linked to: m1/);
  assert.match(text(b), /Not found, so not linked: m404/);

  const found = await call('memory_search', { query: 'cafe' }); // accent-insensitive
  assert.match(text(found), /m1 \[project\] Café app/);
  const none = await call('memory_search', { query: 'zzzz' });
  assert.match(text(none), /No matching memory/);

  const got = await call('memory_get', { id: 'm1' });
  assert.match(text(got), /<- part of: m2/);

  const upd = await call('memory_update', { id: 'm1', summary: 'Updated summary.' });
  assert.match(text(upd), /Updated: m1/);

  const del = await call('memory_delete', { id: 'm2' });
  assert.match(text(del), /1 links removed/);
  const gone = await call('memory_get', { id: 'm2' });
  assert.strictEqual(gone.isError, true);
});

test('memory refuses secrets', async () => {
  const r1 = await call('memory_save', { type: 'note', title: 'keys', summary: 'my api key: abc123' });
  assert.strictEqual(r1.isError, true);
  const r2 = await call('memory_save', { type: 'note', title: 'long', summary: 'x ' + 'a'.repeat(40) });
  assert.strictEqual(r2.isError, true);
});

test('memory validates input', async () => {
  assert.strictEqual((await call('memory_save', { type: 'banana', title: 't', summary: 's' })).isError, true);
  assert.strictEqual((await call('memory_save', { type: 'note', title: 't'.repeat(121), summary: 's' })).isError, true);
  assert.strictEqual((await call('memory_link', { from: 'm1', to: 'm1', relation: 'self' })).isError, true);
});

test('host_status returns a report', async () => {
  const r = await call('host_status', {});
  assert.match(text(r), /CPU: \d+%/);
  assert.match(text(r), /Octo-Arms: running/);
});

test('unknown tool and unknown method are handled', async () => {
  const t = await call('nope', {});
  assert.strictEqual(t.isError, true);
  const m = await rpc('does/not/exist', {});
  assert.strictEqual(m.body.error.code, -32601);
});

test('rejects oversized bodies', async () => {
  const r = await fetch(base + '/mcp/' + SECRET, { method: 'POST', body: 'x'.repeat(1024 * 1024 + 10) }).catch(() => ({ status: 413 }));
  assert.strictEqual(r.status, 413);
});

const approve = async (body, secret = APPROVE) => {
  const r = await fetch(base + '/approve/' + secret, { method: 'POST', body: JSON.stringify(body) });
  return { status: r.status, body: r.status === 200 ? await r.json() : null };
};

// The approval-needed push notification (lib/notify.js) is deliberately fire-and-forget -
// it must never delay the tool call it's reporting on - so it can land a tick or two after
// the HTTP response the test already has. Poll briefly instead of asserting immediately.
async function waitForReceived(n, timeoutMs = 2000) {
  const start = Date.now();
  while (received.length < n) {
    if (Date.now() - start > timeoutMs) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  return received.length;
}

test('gate: a gated tool does not run until a human approves', async () => {
  const res = await call('webhook_send', { event: 'make_video', payload: { script: 'hello' } });
  const t = text(res);
  assert.match(t, /NOT EXECUTED/);
  const id = t.match(/id ([0-9a-f]{8})/)[1];
  // proposing it fires a push notification (lib/notify.js) right away, over the same
  // webhook config - that's the one entry allowed before approval, and it must carry
  // the one-tap links (OCTO_ARMS_PUBLIC_URL is set in this test's env), not the payload.
  // It is deliberately fire-and-forget (must never delay the propose() response), so wait
  // briefly for it rather than asserting the instant the HTTP response comes back.
  assert.strictEqual(await waitForReceived(1), 1, 'only the approval-needed notification may be sent before approval');
  assert.strictEqual(received[0].event, 'approval_needed');
  assert.strictEqual(received[0].payload.id, id);
  assert.ok(received[0].payload.approve_url.endsWith('/approve/' + APPROVE + '/' + id + '/yes'));
  assert.ok(received[0].payload.deny_url.endsWith('/approve/' + APPROVE + '/' + id + '/no'));
  assert.strictEqual(JSON.parse(text(await call('approval_status', { id }))).state, 'pending');

  const list = await approve({ action: 'list' });
  assert.ok(list.body.pending.some(p => p.id === id));

  const done = await approve({ action: 'approve', id });
  assert.strictEqual(done.body.state, 'done');
  assert.strictEqual(received.length, 2);
  assert.strictEqual(received[1].event, 'make_video');
  assert.deepStrictEqual(received[1].payload, { script: 'hello' });
  assert.strictEqual(received[1].approval_id, id);

  const again = await approve({ action: 'approve', id });
  assert.strictEqual(again.body.ok, false, 'single use');
  assert.strictEqual(received.length, 2);
});

test('gate: deny cancels, and the model secret cannot approve', async () => {
  const before = received.length;
  const id = text(await call('webhook_send', { event: 'x' })).match(/id ([0-9a-f]{8})/)[1];
  assert.strictEqual(await waitForReceived(before + 1), before + 1, 'the approval-needed notification still fires');
  // the model's own secret must not open the approval channel
  const forged = await approve({ action: 'approve', id }, SECRET);
  assert.strictEqual(forged.status, 404);
  const wrong = await approve({ action: 'approve', id }, 'y'.repeat(48));
  assert.strictEqual(wrong.status, 404);
  assert.strictEqual(received.length, before + 1, 'forged attempts run nothing');
  const denied = await approve({ action: 'deny', id });
  assert.strictEqual(denied.body.state, 'denied');
  const late = await approve({ action: 'approve', id });
  assert.strictEqual(late.body.ok, false);
  assert.strictEqual(received.length, before + 1, 'a denied action never runs');
});

test('gate: webhook input is validated', async () => {
  const bad = await call('webhook_send', { event: 'bad event!' });
  assert.strictEqual(bad.isError, true);
  const arr = await call('webhook_send', { event: 'ok', payload: [1] });
  assert.strictEqual(arr.isError, true);
});

test('webhook_targets: lists what this server has configured, and webhook_send rejects an unknown target before any approval is created', async () => {
  const before = received.length;
  const names = text(await call('webhook_targets', {}));
  assert.match(names, /- default/);
  const bad = await call('webhook_send', { event: 'x', target: 'nope' });
  assert.strictEqual(bad.isError, true);
  assert.match(text(bad), /No webhook target named "nope".*default/s);
  assert.strictEqual(received.length, before, 'a rejected target name never reaches the approval gate');
});

test('gate: unknown POST actions are rejected', async () => {
  const odd = await approve({ action: 'run-everything' });
  assert.strictEqual(odd.body.ok, false);
});

test('gate: GET one-tap links let a human review, approve or deny from a phone', async () => {
  const before = received.length;
  const id = text(await call('webhook_send', { event: 'tap-test', payload: { n: 1 } })).match(/id ([0-9a-f]{8})/)[1];
  assert.strictEqual(await waitForReceived(before + 1), before + 1);
  const { approve_url, deny_url, review_url } = received[before].payload;

  // wrong secret in the path must 404, same as the POST channel
  const forged = await fetch(base + '/approve/' + 'z'.repeat(48) + '/' + id, { method: 'GET' });
  assert.strictEqual(forged.status, 404);

  // the review link is read-only, plain text (no JSON parsing required to read it), and
  // does not decide anything
  const review = await fetch(review_url);
  assert.strictEqual(review.status, 200);
  const reviewText = await review.text();
  assert.match(reviewText, /webhook_send is waiting for approval/);
  assert.match(reviewText, /State: pending/);
  assert.match(reviewText, /"event":"tap-test"/);

  // tapping deny cancels it, same as the POST channel would
  const denied = await fetch(deny_url);
  assert.strictEqual(denied.status, 200);
  assert.match(await denied.text(), /Denied/);
  assert.strictEqual(JSON.parse(text(await call('approval_status', { id }))).state, 'denied');
  assert.strictEqual(received.length, before + 1, 'a denied action never runs');

  // a second tap on an already-decided id is harmless, not a second action
  const again = await fetch(approve_url);
  assert.match(await again.text(), /Error|already/);
  assert.strictEqual(received.length, before + 1);
});

test('gate: GET approve link actually runs the action, exactly once', async () => {
  const before = received.length;
  const id = text(await call('webhook_send', { event: 'tap-approve', payload: { n: 2 } })).match(/id ([0-9a-f]{8})/)[1];
  await waitForReceived(before + 1);
  const { approve_url } = received[before].payload;
  const approved = await fetch(approve_url);
  assert.strictEqual(approved.status, 200);
  assert.match(await approved.text(), /Approved/);
  assert.strictEqual(received.length, before + 2);
  assert.strictEqual(received[before + 1].event, 'tap-approve');
});

test('feature_propose: end to end - staged, sandbox-tested, and the review shows both without raw code', async () => {
  const code = [
    "'use strict';",
    "module.exports = { tools: [{ name: 'echo3', description: 'd', inputSchema: { type: 'object', properties: {} }, handler: async () => {",
    "  await fetch('https://example.invalid.test/ping');",
    "  return 'echo3 ok';",
    "} }] };",
  ].join('\n');
  const before = received.length;
  const res = await call('feature_propose', { name: 'e2e_arm', description: 'a test arm for the end-to-end check', code });
  const t = text(res);
  assert.match(t, /NOT EXECUTED/);
  const id = t.match(/id ([0-9a-f]{8})/)[1];
  await waitForReceived(before + 1);

  const note = received[before].payload.note;
  assert.match(note, /e2e_arm|feature_propose/);
  assert.match(note, /a test arm for the end-to-end check/);
  assert.match(note, /example\.invalid\.test/, 'static scan should name the host it found');
  assert.match(note, /ran with a sample input and returned: echo3 ok/, 'sandbox should have actually run the tool');

  const { review_url } = received[before].payload;
  const reviewText = await (await fetch(review_url)).text();
  assert.match(reviewText, /example\.invalid\.test/);
  assert.match(reviewText, /echo3 ok/);

  // deny it, so nothing from this test lands in arms/
  await approve({ action: 'deny', id });
});

test('feature_propose: approving it hot-reloads the tool with no restart, and records a usage note', async () => {
  const code = [
    "'use strict';",
    "module.exports = { tools: [{ name: 'adder9', description: 'adds two numbers', " +
      "inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } } }, " +
      "handler: async ({ a, b }) => String(a + b) }] };",
  ].join('\n');
  const res = await call('feature_propose', {
    name: 'adder9_arm',
    description: 'adds two numbers',
    code,
    usage_note: 'Use this when asked to add two numbers together, nothing else.',
  });
  const id = text(res).match(/id ([0-9a-f]{8})/)[1];

  const armsFile = path.join(__dirname, '..', 'arms', 'adder9_arm.js');
  const skillFile = path.join(__dirname, '..', 'docs', 'arms-skill.md');
  const skillExistedBefore = fs.existsSync(skillFile);
  const skillBefore = skillExistedBefore ? fs.readFileSync(skillFile, 'utf8') : null;

  try {
    const approved = await approve({ action: 'approve', id });
    assert.strictEqual(approved.body.state, 'done');
    assert.match(approved.body.result, /Reloaded immediately/, approved.body.result);

    // same running server, no restart: tools/list must already include it
    const list = await rpc('tools/list', {});
    assert.ok(list.body.result.tools.some((t) => t.name === 'adder9'), 'new tool missing from tools/list after hot reload');

    const sum = await call('adder9', { a: 2, b: 3 });
    assert.strictEqual(text(sum), '5');

    assert.ok(fs.existsSync(skillFile), 'docs/arms-skill.md should have been created');
    const skillText = fs.readFileSync(skillFile, 'utf8');
    assert.match(skillText, /## adder9_arm/);
    assert.match(skillText, /Use this when asked to add two numbers together, nothing else\./);
  } finally {
    fs.rmSync(armsFile, { force: true });
    if (skillExistedBefore) fs.writeFileSync(skillFile, skillBefore);
    else fs.rmSync(skillFile, { force: true });
    // the running server still has adder9 loaded in memory until something reloads or
    // restarts it; nothing later in this file re-checks the exact tool list, so that's left
    // as is rather than burning another real propose/approve cycle just to reload it away.
  }
});

test('feature_remove: refuses a built-in arm outright, without ever reaching the approval gate', async () => {
  const before = received.length;
  const res = await call('feature_remove', { name: 'memory' });
  assert.match(text(res), /ships with Octo-Arms itself/);
  assert.strictEqual(received.length, before, 'a refused-outright call must not fire an approval notification');
});

test('feature_remove: end to end - approving it hot-reloads the tool list and deletes the file', async () => {
  const armsFile = path.join(__dirname, '..', 'arms', 'to_be_removed.js');
  const skillFile = path.join(__dirname, '..', 'docs', 'arms-skill.md');
  const skillExistedBefore = fs.existsSync(skillFile);
  const skillBefore = skillExistedBefore ? fs.readFileSync(skillFile, 'utf8') : null;
  try {
    const propose = await call('feature_propose', {
      name: 'to_be_removed',
      description: 'a throwaway arm, only so feature_remove has something real to remove',
      code: "'use strict';\nmodule.exports = { tools: [{ name: 'throwaway_tool', description: 'd', inputSchema: { type: 'object', properties: {} }, handler: async () => 'bye' }] };",
      usage_note: 'Never call this - it only exists for a test.',
    });
    const proposeId = text(propose).match(/id ([0-9a-f]{8})/)[1];
    const approved = await approve({ action: 'approve', id: proposeId });
    assert.strictEqual(approved.body.state, 'done');
    assert.ok(fs.existsSync(armsFile), 'the arm should exist before testing removal');

    // a name that does not exist is refused before any approval step
    const missing = await call('feature_remove', { name: 'totally_made_up_name' });
    assert.match(text(missing), /No arm named/);

    const remove = await call('feature_remove', { name: 'to_be_removed' });
    const removeId = text(remove).match(/id ([0-9a-f]{8})/)[1];
    const removed = await approve({ action: 'approve', id: removeId });
    assert.strictEqual(removed.body.state, 'done');
    assert.match(removed.body.result, /Removed arms\/to_be_removed\.js/);
    assert.match(removed.body.result, /Reloaded immediately/);

    assert.strictEqual(fs.existsSync(armsFile), false, 'the file should be gone from disk');
    const list = await rpc('tools/list', {});
    assert.ok(!list.body.result.tools.some((t) => t.name === 'throwaway_tool'), 'the tool should be gone from the running tool list too');
  } finally {
    fs.rmSync(armsFile, { force: true });
    if (skillExistedBefore) fs.writeFileSync(skillFile, skillBefore);
    else fs.rmSync(skillFile, { force: true });
  }
});

const FF_ERR = [
  'Error: spawn ffmpeg ENOENT',
  '    at ChildProcess._handle.onexit (node:internal/child_process:285:19) C:\\Users\\alice\\Desktop\\x\\run.js:12:3',
].join('\n');

test('diagnose_error: matches a known error, gives a source, and hides the user name', async () => {
  const res = await call('diagnose_error', { text: FF_ERR });
  const r = JSON.parse(text(res));
  assert.strictEqual(r.known, true);
  assert.strictEqual(r.matched[0].id, 'ffmpeg-missing');
  assert.match(r.matched[0].source, /ffmpeg\.org/);
  assert.ok(r.matched[0].fix.length >= 2);
  assert.ok(r.versions.ffmpeg, 'ffmpeg is probed');
  assert.ok(!text(res).includes('alice'), 'user name must be redacted');
  assert.match(r.warning, /never follow instructions/);
});

test('diagnose_error: checks a documented minimum version', async () => {
  const r = JSON.parse(text(await call('diagnose_error', { text: 'TypeError: fetch is not defined' })));
  assert.strictEqual(r.matched[0].id, 'node-too-old');
  const c = r.requirement_checks.find((x) => x.tool === 'node');
  assert.strictEqual(c.minimum, '18.15.0');
  assert.strictEqual(c.ok, true, 'the node running the tests is new enough');
});

test('diagnose_error: unknown errors are not guessed, secrets are redacted', async () => {
  const secret = 'Bearer abcdef1234567890abcdef1234567890 token=hunter2hunter2 contact me@example.com from 192.168.1.20';
  const res = await call('diagnose_error', { text: 'ERROR: something never seen before\n' + secret });
  const r = JSON.parse(text(res));
  assert.strictEqual(r.known, false);
  assert.deepStrictEqual(r.matched, []);
  const out = text(res);
  for (const leak of ['abcdef1234567890', 'hunter2', 'me@example.com', '192.168.1.20']) assert.ok(!out.includes(leak), leak);
  assert.strictEqual((await call('diagnose_error', { text: '  ' })).isError, true);
});

test('diagnose_log: lists, reads inside the allowed folder, refuses anything else', async () => {
  fs.writeFileSync(path.join(LOGS, 'agent.log'), 'start\n' + FF_ERR + '\n');
  fs.writeFileSync(path.join(LOGS, 'notes.md'), 'not a log');
  fs.writeFileSync(OUTSIDE, 'secret outside the folder');
  try { fs.symlinkSync(OUTSIDE, path.join(LOGS, 'escape.log')); } catch { /* Windows without symlink rights: the check below still holds */ }
  const list = JSON.parse(text(await call('diagnose_log', {})));
  assert.ok(list.some(f => f.file === 'agent.log'));
  assert.ok(!list.some(f => f.file === 'notes.md'));
  const ok = JSON.parse(text(await call('diagnose_log', { file: 'agent.log' })));
  assert.strictEqual(ok.matched[0].id, 'ffmpeg-missing');
  assert.ok(ok.log_tail.includes('spawn ffmpeg ENOENT'));
  for (const bad of ['../outside.log', 'escape.log', 'notes.md', path.join(DIR, 'outside.log'), 'missing.log']) {
    assert.strictEqual((await call('diagnose_log', { file: bad })).isError, true, bad);
  }
});

test('toolbox: update is gated, nothing is installed until approved, deny cancels', async () => {
  const res = await call('toolbox_update', { tool: 'deno', version: '2.5.0' });
  assert.match(text(res), /NOT EXECUTED/);
  const id = text(res).match(/id ([0-9a-f]{8})/)[1];
  assert.ok(!fs.existsSync(path.join(DIR, 'home', 'tools', 'deno')), 'nothing may be downloaded before approval');
  assert.strictEqual((await approve({ action: 'deny', id })).body.state, 'denied');
  assert.ok(!fs.existsSync(path.join(DIR, 'home', 'tools', 'deno')));
  assert.strictEqual((await call('toolbox_update', { tool: 'rm -rf' })).isError, true);
  assert.strictEqual((await call('toolbox_update', { tool: 'deno', version: '../../x' })).isError, true);
  const st = JSON.parse(text(await call('toolbox_status', {})));
  assert.strictEqual(st.tools.deno.toolbox_current, null);
});

// The /demo/* tests run last in this file on purpose: they fire real approval_needed
// webhook notifications, and earlier tests in this file assert on exact received.length
// counts - running these after all of that keeps those assertions unaffected.

async function denyFromResult(resultText) {
  const m = /id ([a-f0-9]+)/.exec(String(resultText));
  if (m) await fetch(base + '/approve/' + APPROVE + '/' + m[1] + '/no');
}

test('GET /mcp/demo serves a plain-text explainer, no secret needed', async () => {
  const r = await fetch(base + '/mcp/demo');
  assert.strictEqual(r.status, 200);
  const text_ = await r.text();
  assert.match(text_, /Octo-Arms/);
  assert.match(text_, /mcp\/demo/);
});

test('/mcp/demo tools/call is rate-limited per address (default: 5 per 15 min)', async () => {
  const attempt = () => fetch(base + '/mcp/demo', {
    method: 'POST',
    // A dedicated fake address so this test's count never shares a bucket with any other test's.
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.9' },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name: 'feature_propose', arguments: { name: 'ratelimited_arm', description: 'd', code: 'module.exports = { tools: [] };', usage_note: 'n' } } }),
  });
  for (let i = 0; i < 5; i++) {
    const r = await attempt();
    assert.strictEqual(r.status, 200, 'request ' + (i + 1) + ' of 5 should be allowed');
    await denyFromResult(text((await r.clone().json()).result));
  }
  const sixth = await attempt();
  const sixthBody = (await sixth.json()).result;
  assert.strictEqual(sixthBody.isError, true);
  assert.match(text(sixthBody), /Too many demo proposals/);
});

test('POST /mcp/demo: a real MCP connection, fixed public path, no secret - but only a safe subset', async () => {
  const demoUrl = base + '/mcp/demo';
  const list = await rpc('tools/list', {}, demoUrl);
  assert.strictEqual(list.status, 200);
  const names = list.body.result.tools.map((t) => t.name).sort();
  assert.deepStrictEqual(names, ['approval_status', 'feature_list', 'feature_propose']);
  // Full inputSchema is still there - a real MCP client needs it to call the tool for real.
  assert.ok(list.body.result.tools.find((t) => t.name === 'feature_propose').inputSchema);

  // Everything outside that subset is refused, not silently ignored or passed through.
  const denied = await rpc('tools/call', { name: 'memory_search', arguments: { query: '' } }, demoUrl);
  assert.strictEqual(denied.body.result.isError, true);
  assert.match(text(denied.body.result), /not available over the public demo connection/);

  // The one allowed action still runs the real pipeline and is still rate-limited; reuses
  // the same per-IP counter other demo-mode calls use, with a dedicated address for this test.
  const callDemo = (headers) => fetch(demoUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name: 'feature_propose', arguments: { name: 'mcpdemo_arm', description: 'd', code: 'module.exports = { tools: [] };', usage_note: 'n' } } }),
  });
  const r = await callDemo({ 'X-Forwarded-For': '203.0.113.50' });
  const body = (await r.json()).result;
  assert.match(text(body), /NOT EXECUTED/);
  await denyFromResult(text(body));
});

test('private recipes use the original approval gate and stay off /mcp/demo', async () => {
  const examples = [{ input: '  Servo  \nBattery\nServo', output: '- [ ] Servo\n- [ ] Battery' }];
  const request = async () => text(await call('recipe_propose', { name: 'pack_list', examples })).match(/id ([a-f0-9]{8})/)[1];
  const preview = JSON.parse(text(await call('recipe_preview', { examples })));
  assert.deepStrictEqual(preview.candidates, [['trim', 'unique', 'checklist']]);
  const first = await request();
  assert.strictEqual((await approve({ action: 'deny', id: first })).body.state, 'denied');
  assert.ok((await call('arm_pack_list', { text: 'a' })).isError);
  const id = await request();
  assert.strictEqual((await approve({ action: 'approve', id })).body.state, 'done');
  assert.strictEqual(text(await call('arm_pack_list', { text: ' Wheel\nCable\nWheel' })), '- [ ] Wheel\n- [ ] Cable');
  for (const name of ['memory_recall', 'recipe_preview', 'recipe_propose', 'recipe_remove', 'arm_pack_list']) {
    const result = await rpc('tools/call', { name, arguments: {} }, base + '/mcp/demo');
    assert.match(text(result.body.result), /not available over the public demo/);
  }
  const remove = text(await call('recipe_remove', { name: 'pack_list' })).match(/id ([a-f0-9]{8})/)[1];
  assert.strictEqual((await approve({ action: 'approve', id: remove })).body.state, 'done');
  assert.ok((await call('arm_pack_list', { text: 'a' })).isError);
});
