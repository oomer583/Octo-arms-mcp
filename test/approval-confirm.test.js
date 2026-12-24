'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const approvalHttp = require('../lib/approval-http');

const project = path.resolve(__dirname, '..');

async function fixture(t, mode) {
  const temporary = net.createServer();
  await new Promise(resolve => temporary.listen(0, '127.0.0.1', resolve));
  const port = temporary.address().port;
  await new Promise(resolve => temporary.close(resolve));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-approval-confirm-'));
  const human = randomBytes(24).toString('hex');
  const model = randomBytes(24).toString('hex');
  // Actual server with synthetic proposals only. No external notifier, live
  // tools, credentials, real user data, or remote configuration is loaded.
  const child = spawn(process.execPath, ['-e', `
    const gate = require('./lib/gate');
    require('./lib/notify').approvalNeeded = async () => {};
    const { server } = require('./server');
    let count = 0;
    server.once('listening', () => {
      const ids = Array.from({length: 4}, (_, n) => gate.propose(
        'fixture', { text: 'Review test ' + n }, () => 'fixture completed ' + (++count)
      ).match(/id ([0-9a-f]{8})/)[1]);
      process.send(ids);
    });
  `], {
    cwd: project,
    env: {
      PATH: process.env.PATH || '',
      HOME: dir,
      OCTO_ARMS_ENV: path.join(dir, 'none.env'),
      OCTO_ARMS_HOME: dir,
      OCTO_ARMS_MEMORY_FILE: path.join(dir, 'memory.json'),
      OCTO_ARMS_ARMS: 'approval',
      OCTO_ARMS_PORT: String(port),
      OCTO_ARMS_SECRET: model,
      OCTO_ARMS_APPROVE_SECRET: human,
      OCTO_ARMS_APPROVAL_LINK_MODE: mode,
      OCTO_ARMS_APPROVAL_TTL_MIN: '1',
    },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const ids = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Approval fixture did not start')), 5000);
    child.once('message', ids => { clearTimeout(timer); resolve(ids); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error('Approval fixture exited: ' + code)); });
    child.once('error', err => { clearTimeout(timer); reject(err); });
  });
  const base = 'http://127.0.0.1:' + port;
  const route = base + '/approve/' + human;
  async function status(id) {
    const result = await fetch(base + '/mcp/' + model, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'approval_status', arguments: { id } } }),
    });
    const body = await result.json();
    return JSON.parse(body.result.content[0].text);
  }
  return { base, route, ids, status };
}
function nonceFrom(html) {
  const match = html.match(/<input\b[^>]*\bname="nonce"[^>]*>/i);
  assert.ok(match, 'Pending review should display a confirmation field');
  const value = match[0].match(/\bvalue="([a-f0-9]{64})"/);
  assert.ok(value, 'Confirmation field should carry a token');
  return value[1];
}

test('confirm mode opens read-only previews, then an explicit human form produces a receipt', { timeout: 15000 }, async t => {
  const { base, route, ids: [approve, deny, json, untouched], status } = await fixture(t, 'confirm');
  const preview = await fetch(route + '/' + approve + '/yes');
  assert.equal(preview.status, 200);
  assert.match(preview.headers.get('content-type'), /^text\/html/);
  assert.equal(preview.headers.get('cache-control'), 'no-store');
  assert.match(preview.headers.get('content-security-policy'), /form-action 'self'/);
  const approveToken = nonceFrom(await preview.text());
  assert.equal((await status(approve)).state, 'pending');

  const denyPreview = await fetch(route + '/' + deny + '/no');
  const denyToken = nonceFrom(await denyPreview.text());
  assert.equal((await status(deny)).state, 'pending');

  const plain = await fetch(route + '/' + untouched);
  assert.match(plain.headers.get('content-type'), /^text\/plain/);
  assert.match(await plain.text(), /State: pending/);

  const form = (id, decision, nonce, origin = base) => fetch(route + '/' + id, {
    method: 'POST',
    headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
    body: new URLSearchParams({ decision, nonce }),
  });
  const missing = await fetch(route + '/' + approve, {
    method: 'POST', body: new URLSearchParams({ decision: 'yes' }),
  });
  assert.equal(missing.status, 400);
  assert.equal((await status(approve)).state, 'pending');

  // Navigation forms on the no-referrer review page have an opaque Origin
  // even on the same host. Explicit same-origin metadata + HMAC are needed.
  const done = await form(approve, 'yes', approveToken, 'null');
  assert.equal(done.status, 200);
  assert.ok(!(await done.text()).includes('name="nonce"'));
  assert.equal((await status(approve)).result, 'fixture completed 1');
  const repeated = await form(approve, 'yes', approveToken);
  assert.equal(repeated.status, 409);
  assert.equal((await status(approve)).result, 'fixture completed 1');
  const canceled = await form(deny, 'no', denyToken);
  assert.equal(canceled.status, 200);
  assert.equal((await status(deny)).state, 'denied');

  const api = await fetch(route, { method: 'POST', body: JSON.stringify({ action: 'approve', id: json }) });
  assert.deepEqual(await api.json(), { ok: true, state: 'done', result: 'fixture completed 2' });
  assert.equal((await status(untouched)).state, 'pending');
});

test('legacy mode preserves the existing one-tap decision and plain text review, while the browser review is read-only', { timeout: 15000 }, async t => {
  const { route, ids: [id], status } = await fixture(t, 'legacy');
  const plain = await fetch(route + '/' + id);
  assert.match(plain.headers.get('content-type'), /^text\/plain/);
  assert.match(await plain.text(), /State: pending/);
  const review = await fetch(route + '/' + id, { headers: { Accept: 'text/html' } });
  assert.match(review.headers.get('content-type'), /^text\/html/);
  nonceFrom(await review.text());
  assert.equal((await status(id)).state, 'pending');
  const done = await fetch(route + '/' + id + '/yes');
  assert.match(await done.text(), /Approved/);
  assert.equal((await status(id)).result, 'fixture completed 1');
});

test('confirmation validation binds the exact active receipt and rejects malformed form submissions', () => {
  const receipt = { state: 'pending', createdAt: '2026-01-01T00:00:00Z', expires: '2026-01-01T00:01:00Z' };
  const token = approvalHttp.confirmationToken('12345678', receipt, 'synthetic-review-key');
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.ok(approvalHttp.validConfirmationToken(token, '12345678', receipt, 'synthetic-review-key'));
  assert.equal(approvalHttp.validConfirmationToken(token, '23456789', receipt, 'synthetic-review-key'), false);
  assert.equal(approvalHttp.validConfirmationToken(token, '12345678', { ...receipt, state: 'expired' }, 'synthetic-review-key'), false);
  assert.equal(approvalHttp.parseConfirmation('decision=yes'), null);
  assert.equal(approvalHttp.parseConfirmation('decision=yes&decision=no&nonce=' + token), null);
  assert.deepEqual(approvalHttp.parseConfirmation('decision=yes&nonce=' + token), { decision: 'yes', nonce: token });
});

test('origin policy allows same-origin form and ordinary non-browser JSON clients', () => {
  const socket = { encrypted: false };
  const trusted = { socket, headers: { host: 'localhost:3333', origin: 'http://localhost:3333', 'sec-fetch-site': 'same-origin' } };
  const cli = { socket, headers: { host: 'localhost:3333' } };
  assert.equal(approvalHttp.sameOriginReview(trusted), true);
  assert.equal(approvalHttp.sameOriginReview(cli), true);
  assert.equal(approvalHttp.sameOriginReview({ ...trusted, headers: { ...trusted.headers, origin: 'https://elsewhere.example' } }), false);
  assert.equal(approvalHttp.sameOriginReview({ ...trusted, headers: { ...trusted.headers, 'sec-fetch-site': 'cross-site' } }), false);
  assert.equal(approvalHttp.sameOriginReview({ ...trusted, headers: { ...trusted.headers, origin: 'https://review.example' } }, 'https://review.example'), true);
  const opaque = { ...trusted, headers: { ...trusted.headers, origin: 'null' } };
  assert.equal(approvalHttp.sameOriginReview(opaque), false); // JSON API
  assert.equal(approvalHttp.sameOriginReview(opaque, undefined, true), true); // HMAC form only
  assert.equal(approvalHttp.sameOriginReview({ socket, headers: { host: 'localhost:3333', origin: 'null' } }, undefined, true), false);
  assert.equal(approvalHttp.sameOriginReview({ ...opaque, headers: { ...opaque.headers, 'sec-fetch-site': 'cross-site' } }, undefined, true), false);
});
