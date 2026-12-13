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
const repo = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-arms-'));
const LOGS = path.join(DIR, 'logs');
const OUTSIDE = path.join(DIR, 'outside.log');
fs.mkdirSync(LOGS);
const APPROVE = crypto.randomBytes(24).toString('hex');
let child;
let receiver;
const received = [];

const fixture = path.join(DIR, 'server');
let base;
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
  // Trusted-JS tests need to install and remove arms. Always use a throwaway
  // server so they cannot overwrite an owner's local files or invoke their arms.
  for (const file of ['server.js', 'package.json', 'lib', 'knowledge']) {
    fs.cpSync(path.join(repo, file), path.join(fixture, file), { recursive: true });
  }
  fs.mkdirSync(path.join(fixture, 'arms'));
  for (const arm of ['memory', 'selfdev', 'approval', 'diagnose', 'host', 'recipes', 'toolbox', 'webhook']) {
    fs.copyFileSync(path.join(repo, 'arms', arm + '.js'), path.join(fixture, 'arms', arm + '.js'));
  }
  receiver = http.createServer((req, res) => {
    let b = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { b += c; });
    req.on('end', () => { received.push(JSON.parse(b)); res.writeHead(200); res.end('got it'); });
  });
  await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
  child = spawn(process.execPath, [path.join(fixture, 'server.js')], {
    cwd: fixture,
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      OCTO_ARMS_SECRET: SECRET, OCTO_ARMS_PORT: '0', OCTO_ARMS_APPROVE_SECRET: APPROVE,
      OCTO_ARMS_LOG_DIRS: LOGS, OCTO_ARMS_HOME: path.join(DIR, 'home'), OCTO_ARMS_TRUSTED_JS: '1',
      OCTO_ARMS_WEBHOOK_URL: 'http://127.0.0.1:' + receiver.address().port + '/hook',
      OCTO_ARMS_PUBLIC_URL: 'https://example.test', OCTO_ARMS_MEMORY_FILE: path.join(DIR, 'memory.json'),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', d => {
      const match = String(d).match(/Octo-Arms ready on (127\.0\.0\.1:\d+)/);
      if (match) { base = 'http://' + match[1]; resolve(); }
    });
    child.on('exit', (c) => reject(new Error('server exited early: ' + c)));
    setTimeout(() => reject(new Error('server did not start')), 5000).unref();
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
  const { name, version } = require('../package.json');
  assert.deepStrictEqual(init.body.result.serverInfo, { name, version });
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
  const r = await fetch(base + '/mcp/' + SECRET, { method: 'POST', body: 'x'.repeat(1024 * 1024 + 10) });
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
  // an inert review link, without either credential or any of the proposed payload.
  // It is deliberately fire-and-forget (must never delay the propose() response), so wait
  // briefly for it rather than asserting the instant the HTTP response comes back.
  assert.strictEqual(await waitForReceived(1), 1, 'only the approval-needed notification may be sent before approval');
  assert.strictEqual(received[0].event, 'approval_needed');
  assert.strictEqual(received[0].payload.id, id);
  assert.strictEqual(received[0].payload.review_url, 'https://example.test/review/' + id);
  assert.ok(!JSON.stringify(received[0]).includes(APPROVE));
  assert.ok(!JSON.stringify(received[0]).includes(SECRET));
  assert.doesNotMatch(JSON.stringify(received[0]), /make_video|hello|approve_url|deny_url/);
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

async function submitForm(id, fields, origin = base) {
  return fetch(base + '/review/' + id, {
    method: 'POST', headers: { Origin: origin }, body: new URLSearchParams(fields),
  });
}
function formToken(html) {
  return html.match(/name="token" value="([0-9a-f]{64})"/)[1];
}
async function viaBearer(body, secret = APPROVE) {
  return fetch(base + '/approve', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + secret },
    body: JSON.stringify(body),
  });
}

test('gate: previews and GETs cannot decide, explicit form denial cancels', async () => {
  const before = received.length;
  const id = text(await call('webhook_send', { event: 'test', payload: { n: 'Review <sample>' } })).match(/id ([0-9a-f]{8})/)[1];
  assert.strictEqual(await waitForReceived(before + 1), before + 1);
  const login = await fetch(base + new URL(received[before].payload.review_url).pathname);
  assert.strictEqual(login.status, 200);
  assert.strictEqual(login.headers.get('cache-control'), 'no-store');
  assert.strictEqual(login.headers.get('referrer-policy'), 'strict-origin');
  assert.strictEqual(login.headers.get('x-frame-options'), 'DENY');
  assert.match(login.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.doesNotMatch(await login.text(), /webhook_send|sample|name="token"/);
  for (const decision of ['yes', 'no']) {
    const result = await fetch(base + '/approve/' + APPROVE + '/' + id + '/' + decision);
    assert.strictEqual(result.status, 404);
  }
  assert.strictEqual((await submitForm(id, { secret: SECRET })).status, 403);
  assert.strictEqual((await submitForm(id, { action: 'approve' })).status, 403);
  const review = await submitForm(id, { secret: APPROVE });
  assert.strictEqual(review.status, 200);
  const page = await review.text();
  assert.match(page, /webhook_send/);
  assert.match(page, /Review &lt;sample&gt;/);
  assert.ok(!page.includes(APPROVE));
  const token = formToken(page);
  const fields = { action: 'deny', token };
  assert.strictEqual((await submitForm(id, fields, 'https://other.example')).status, 403);
  assert.strictEqual(JSON.parse(text(await call('approval_status', { id }))).state, 'pending');
  const denied = await submitForm(id, fields);
  assert.strictEqual(denied.status, 200);
  assert.match(await denied.text(), /Denied/);
  assert.strictEqual(JSON.parse(text(await call('approval_status', { id }))).state, 'denied');
  assert.strictEqual((await submitForm(id, { action: 'approve', token })).status, 403);
  assert.strictEqual(received.length, before + 1);
});

test('gate: human form authorizes exactly one item, once', async () => {
  const before = received.length;
  const id = text(await call('webhook_send', { event: 'first' })).match(/id ([0-9a-f]{8})/)[1];
  const other = text(await call('webhook_send', { event: 'second' })).match(/id ([0-9a-f]{8})/)[1];
  await waitForReceived(before + 2);
  const page = await (await fetch(base + '/approve/' + APPROVE + '/' + id)).text();
  const fields = { action: 'approve', token: formToken(page) };
  assert.strictEqual((await submitForm(other, fields)).status, 403);
  assert.strictEqual((await viaBearer({ action: 'review', id }, SECRET)).status, 404);
  assert.strictEqual((await (await viaBearer({ action: 'review', id })).json()).args.event, 'first');
  assert.strictEqual((await (await viaBearer({ action: 'deny', id: other })).json()).state, 'denied');
  const approved = await submitForm(id, fields);
  assert.strictEqual(approved.status, 200);
  assert.match(await approved.text(), /Approved/);
  assert.strictEqual((await submitForm(id, fields)).status, 403);
  assert.strictEqual(received.length, before + 3);
  assert.strictEqual(received[before + 2].event, 'first');
});

test('feature_propose: source and digest are shown only to the authenticated reviewer', async () => {
  const code = [
    "'use strict';",
    "module.exports = { tools: [{ name: 'echo3', description: 'd', inputSchema: { type: 'object', properties: {} },",
    "  handler: async () => 'private sample'",
    "}] };",
  ].join('\n');
  const before = received.length;
  const res = await call('feature_propose', {
    name: 'e2e_arm', description: 'a test arm for the end-to-end check', code, usage_note: 'Test only.',
  });
  const id = text(res).match(/id ([0-9a-f]{8})/)[1];
  await waitForReceived(before + 1);
  const pushed = JSON.stringify(received[before]);
  assert.doesNotMatch(pushed, /module.exports|private sample|Test only/);
  const receipt = text(await call('approval_status', { id }));
  assert.doesNotMatch(receipt, /module.exports|private sample|Test only/);
  const page = await (await submitForm(id, { secret: APPROVE })).text();
  assert.match(page, /Syntax checked only/);
  assert.match(page, /private sample/);
  const digest = crypto.createHash('sha256').update(code).digest('hex');
  assert.ok(page.includes(digest));
  const detail = await (await viaBearer({ action: 'review', id })).json();
  assert.strictEqual(detail.args.code, code);
  assert.strictEqual(detail.args.sha256, digest);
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

  const armsFile = path.join(fixture, 'arms', 'adder9_arm.js');
  const skillFile = path.join(fixture, 'docs', 'arms-skill.md');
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
  const armsFile = path.join(fixture, 'arms', 'to_be_removed.js');
  const skillFile = path.join(fixture, 'docs', 'arms-skill.md');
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

test('the public MCP demo path has no access to tools or pending requests', async () => {
  const before = received.length;
  assert.strictEqual((await fetch(base + '/mcp/demo')).status, 404);
  assert.strictEqual((await rpc('tools/list', {}, base + '/mcp/demo')).status, 404);
  assert.strictEqual((await rpc('tools/call', { name: 'feature_list' }, base + '/mcp/demo')).status, 404);
  assert.strictEqual(received.length, before);
});

test('malformed requests have clear error codes and a notification has no reply', async () => {
  const send = body => fetch(base + '/mcp', {
    method: 'POST', headers: { Authorization: 'Bearer ' + SECRET, 'Content-Type': 'application/json' }, body,
  });
  for (const body of ['{', Buffer.from([0xff])]) assert.strictEqual((await send(body)).status, 400);
  assert.strictEqual((await send('[]')).status, 400);
  assert.strictEqual((await send(JSON.stringify(new Array(51).fill({})))).status, 400);
  const batch = await send(JSON.stringify([null, { jsonrpc: '2.0', id: 1, method: 'ping' }]));
  const replies = await batch.json();
  assert.strictEqual(replies[0].error.code, -32600);
  assert.deepStrictEqual(replies[1].result, {});
  assert.strictEqual((await rpc('tools/call', { name: 'feature_list', arguments: [] })).body.error.code, -32602);
  const notification = await send(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
  assert.strictEqual(notification.status, 202);
  assert.strictEqual(await notification.text(), '');
  assert.strictEqual((await rpc('ping', {})).status, 200);
});

test('a UTF-8 character split between HTTP chunks survives intact', async () => {
  const input = 'Robotics ⚙ club';
  const body = Buffer.from(JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'memory_save', arguments: { type: 'project', title: input, summary: 'Workshop' },
    },
  }));
  const boundary = body.indexOf('⚙') + 1;
  const result = await new Promise((resolve, reject) => {
    const req = http.request(base + '/mcp', {
      method: 'POST', headers: { Authorization: 'Bearer ' + SECRET, 'Content-Type': 'application/json' },
    }, res => {
      let response = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { response += chunk; });
      res.on('end', () => resolve(response));
    });
    req.on('error', reject);
    req.write(body.subarray(0, boundary));
    setTimeout(() => req.end(body.subarray(boundary)), 15);
  });
  assert.ok(text(JSON.parse(result).result).includes(input));
});

test('recipe approval by form installs the exact preview and supports removal without a restart', async () => {
  const examples = [{ input: ' wheels \nbattery\nbattery\nCable', output: '- [ ] BATTERY\n- [ ] CABLE\n- [ ] WHEELS' }];
  const proposal = await call('recipe_propose', { name: 'pack_list', examples });
  assert.match(text(proposal), /NOT EXECUTED/);
  const id = text(proposal).match(/id ([0-9a-f]{8})/)[1];
  const toolNames = async () => (await rpc('tools/list', {})).body.result.tools.map(t => t.name);
  assert.ok(!(await toolNames()).includes('arm_pack_list'));
  const detail = await (await viaBearer({ action: 'review', id })).json();
  assert.strictEqual(detail.args.output, examples[0].output);
  const opened = await fetch(base + '/review', {
    method: 'POST', body: new URLSearchParams({ id, secret: APPROVE }), headers: { Origin: base },
  });
  const page = await opened.text();
  assert.match(page, /Install arm_pack_list\?/);
  assert.ok(page.includes(detail.args.sha256));
  assert.ok(page.includes(detail.args.output));
  const decision = await submitForm(id, { action: 'approve', token: formToken(page) });
  assert.match(await decision.text(), /Approved/);
  assert.ok((await toolNames()).includes('arm_pack_list'));
  assert.strictEqual(text(await call('arm_pack_list', { text: 'motor\nwire\nMotor' })), '- [ ] MOTOR\n- [ ] WIRE');
  const remove = await call('recipe_remove', { name: 'pack_list' });
  const removalId = text(remove).match(/id ([0-9a-f]{8})/)[1];
  const removed = await viaBearer({ action: 'approve', id: removalId });
  assert.strictEqual((await removed.json()).state, 'done');
  assert.ok(!(await toolNames()).includes('arm_pack_list'));
});

test('MCP negotiates supported versions and honors the requested transport revision', async () => {
  const version = '2025-06-18';
  const init = await rpc('initialize', { protocolVersion: version });
  assert.strictEqual(init.body.result.protocolVersion, version);
  const fallback = await rpc('initialize', { protocolVersion: 'unsupported' });
  assert.notStrictEqual(fallback.body.result.protocolVersion, 'unsupported');
  const message = { jsonrpc: '2.0', id: 1, method: 'ping' };
  const send = (protocol, data) => fetch(base + '/mcp', {
    method: 'POST', body: JSON.stringify(data),
    headers: { 'MCP-Protocol-Version': protocol, Authorization: 'Bearer ' + SECRET, 'Content-Type': 'application/json' },
  });
  assert.strictEqual((await send('unsupported', message)).status, 400);
  assert.strictEqual((await send(version, message)).status, 200);
  assert.strictEqual((await send(version, [message])).status, 400);
  assert.strictEqual((await send('2025-03-26', [message])).status, 200);
});
