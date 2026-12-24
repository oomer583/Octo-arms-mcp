'use strict';

// This CLI drives the real MCP HTTP server. It never imports gate or tool
// handlers into the caller, nor uses a real account or a saved credential.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const HOST = '127.0.0.1';
const ENTRY = path.resolve(__dirname, '../server.js');
const TOOL = 'arm_release_checklist';
const SELF_TEST = process.argv.includes('--self-test');

// Pick an unused loopback port. Do not connect until our own child has
// confirmed its actual listener over IPC (a racing bind cannot fool this).
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, HOST, () => {
      const { port } = probe.address();
      probe.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function start(root, callerSecret, reviewerSecret) {
  const port = await freePort();
  // Build a fresh environment, NOT a copy. In particular, no remote mirror,
  // webhooks, approval links, NODE_OPTIONS, or proxy/credential variables
  // are inherited. The actual app gets only its three local data-only arms.
  const env = {
    HOME: root, USERPROFILE: root, TMP: root, TEMP: root, TMPDIR: root,
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    OCTO_ARMS_ENV: path.join(root, 'empty.env'),
    OCTO_ARMS_MEMORY_FILE: path.join(root, 'graph.json'),
    OCTO_ARMS_RECIPE_DIR: path.join(root, 'recipes'),
    OCTO_ARMS_HOME: root,
    OCTO_ARMS_ARMS: 'memory,recipes,approval',
    OCTO_ARMS_SECRET: callerSecret,
    OCTO_ARMS_APPROVE_SECRET: reviewerSecret,
    OCTO_ARMS_APPROVAL_LINK_MODE: 'confirm',
    OCTO_ARMS_APPROVAL_TTL_MIN: '10',
    OCTO_ARMS_HOST: HOST,
    OCTO_ARMS_PORT: String(port),
  };
  // No source edits: the IPC wrapper only observes the listening socket.
  // A fetch guard fails the lab if optional network code is ever triggered.
  const wrapper = [
    'globalThis.fetch = async () => { process.send({ unexpectedFetch: true }); throw new Error("Judge lab is offline"); };',
    'const { server } = require(process.argv[1]);',
    'server.once("listening", () => process.send(server.address()));',
    'process.once("disconnect", () => { server.closeAllConnections?.(); server.close(() => process.exit(0)); });',
  ].join('\n');
  const child = spawn(process.execPath, ['-e', wrapper, ENTRY], {
    cwd: root, env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  liveChild = child;
  let unexpectedFetch = false;
  child.on('message', msg => { if (msg.unexpectedFetch) unexpectedFetch = true; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Local server did not become ready.')), 5000);
    function finish(err) {
      clearTimeout(timer);
      child.removeListener('message', onMessage);
      if (err) reject(err); else resolve();
    }
    function onMessage(addr) {
      if (addr.address !== HOST || addr.port !== port) finish(new Error('Unexpected local listener.'));
      else finish();
    }
    child.once('error', () => finish(new Error('Could not launch Node server.')));
    child.once('exit', () => finish(new Error('Local server exited during startup.')));
    child.on('message', onMessage);
  });
  return {
    port, child,
    offline() { assert.equal(unexpectedFetch, false, 'Unexpected outbound fetch'); },
  };
}

let liveChild;
let root;
async function stop() {
  const child = liveChild;
  if (!child) return;
  if (!child.pid) { liveChild = null; return; }
  if (child.exitCode === null && child.signalCode === null) {
    await new Promise(resolve => {
      const kill = setTimeout(() => child.kill('SIGKILL'), 1000);
      child.once('exit', () => { clearTimeout(kill); resolve(); });
      if (child.connected) child.disconnect(); else child.kill();
    });
  }
  liveChild = null;
}

let interrupted = false;
function abort() { interrupted = true; }
process.once('SIGINT', abort);
process.once('SIGTERM', abort);
function active() { if (interrupted) throw new Error('Interrupted; closing the local lab.'); }

// No DNS, redirects, external host or inherited proxy. Limit all responses
// and requests to this isolated child instance.
function request(port, target, { method = 'GET', headers = {}, body = '' } = {}) {
  active();
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: HOST, port, path: target, method, headers, agent: false }, res => {
      const chunks = [];
      let size = 0;
      res.on('error', () => reject(new Error('Local response interrupted.')));
      res.on('data', c => {
        size += c.length;
        if (size > 1024 * 1024) res.destroy(new Error('Response too large'));
        else chunks.push(c);
      });
      res.once('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.setTimeout(3000, () => req.destroy());
    req.once('error', () => reject(new Error('Local request failed.')));
    req.end(body);
  });
}

function client(port, secret) {
  let id = 0;
  async function rpc(method, params) {
    const seq = ++id;
    const body = JSON.stringify({ jsonrpc: '2.0', id: seq, method, params });
    const r = await request(port, '/mcp', {
      method: 'POST', body,
      headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    });
    assert.equal(r.status, 200, 'Expected MCP HTTP 200');
    const response = JSON.parse(r.text);
    assert.equal(response.id, seq);
    assert.ok(response.result, 'Expected MCP result for ' + method);
    return response.result;
  }
  async function call(name, args, expectedError) {
    const result = await rpc('tools/call', { name, arguments: args });
    if (expectedError) {
      assert.equal(result.isError, true, name + ' must refuse');
      assert.match(result.content[0].text, expectedError);
    } else {
      assert.ok(!result.isError, name + ' must succeed');
    }
    return result.content[0].text;
  }
  return {
    call,
    async connect() {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'judge-lab', version: '1' } });
    },
    async has(name) { return (await rpc('tools/list', {})).tools.some(t => t.name === name); },
    async status(id) { return JSON.parse(await call('approval_status', { id })).state; },
  };
}

function savedId(message) {
  const id = /^Saved: (m\d+) /.exec(message)?.[1];
  assert.ok(id, 'Expected a saved graph node');
  return id;
}

function receiptId(message) {
  const id = /\bid ([a-f0-9]{8})\b/.exec(message)?.[1];
  assert.ok(id, 'Expected a pending action receipt');
  return id;
}

function step(n, title) { console.log('\n[' + n + '/5] ' + title); }

async function lab(root) {
  const caller = randomBytes(24).toString('hex');
  const reviewer = randomBytes(24).toString('hex');
  let server = await start(root, caller, reviewer);
  let api = client(server.port, caller);
  await api.connect();
  const file = path.join(root, 'recipes', 'release_checklist.json');
  const unchanged = async () => {
    assert.equal(await api.has(TOOL), false, 'Recipe unexpectedly discoverable');
    assert.equal(fs.existsSync(file), false, 'Recipe unexpectedly persisted');
  };

  console.log('OCTO-ARMS  /  JUDGE LAB\nA fictional developer release. Actual MCP, fresh local data.');
  if (SELF_TEST) console.log('SELF-TEST: the harness will submit the same review forms as a human would.');
  step(1, 'Recall a forgotten release decision');
  const project = savedId(await api.call('memory_save', {
    type: 'project', title: 'Aurora mobile release', summary: 'Prepare a test build for the launch.',
  }));
  const decision = savedId(await api.call('memory_save', {
    type: 'decision', title: 'Release handoff format',
    summary: 'Trim spaces, keep each task once in its original order, use checkboxes.',
    links: [{ target: project, relation: 'used for' }],
  }));
  const recall = async () => {
    const { results } = JSON.parse(await api.call('memory_recall', { query: 'Aurora', expand: true }));
    assert.deepEqual(results.map(row => row.id), [project, decision]);
    assert.deepEqual(results[1].via, { from: decision, to: project, relation: 'used for' });
    console.log('  ' + results[0].title + ' [' + project + ']');
    console.log('  ← used for — ' + results[1].title + ' [' + decision + ']');
    console.log('  ' + results[1].summary);
  };
  await recall();

  step(2, 'Clarify instead of inventing a rule');
  const first = { input: 'Review\nBuild\nReview', output: '- [ ] Review\n- [ ] Build' };
  const wrong = { input: 'Deploy', output: '1. Deploy' };
  const name = 'release_checklist';
  const preview = async examples => JSON.parse(await api.call('recipe_preview', { examples }));
  const ambiguous = await preview([first]);
  assert.ok(ambiguous.question && ambiguous.candidates.length > 1);
  await api.call('recipe_propose', { name, examples: [first] }, /ambiguous/i);
  console.log('  Example #1: checkbox list; ' + ambiguous.candidates.length + ' possible rules.');
  console.log('  Example #2: numbered list. Both examples work alone.');
  assert.ok((await preview([wrong])).candidates.length);
  const conflict = await preview([first, wrong]);
  assert.deepEqual(conflict.candidates, []);
  assert.deepEqual(conflict.diagnosis.conflicts, [{ exampleNumbers: [1, 2], kind: 'inconsistent_examples' }]);
  assert.deepEqual(conflict.diagnosis.repairs.map(r => r.revisit), [[1], [2]]);
  await api.call('recipe_propose', { name, examples: [first, wrong] }, /no rule/i);
  console.log('  Conflict: examples #1 and #2. Revisit either; no arm installed.');

  const steps = ['trim', 'unique', 'checklist'];
  const examples = [first, { input: '  Review  \nBuild\nReview', output: first.output }];
  assert.deepEqual((await preview(examples)).candidates, [steps]);
  await unchanged();
  console.log('  Fictional operator clarifies #2 (spaces + checkboxes).');
  console.log('  One matching rule: ' + steps.join(' → ') + '.');

  async function propose() {
    const id = receiptId(await api.call('recipe_propose', { name, examples }));
    assert.equal(await api.status(id), 'pending');
    await unchanged();
    return id;
  }
  async function human(id, choice) {
    // Read a real review page. A link-preview GET must not release an action.
    const target = '/approve/' + reviewer + '/' + id;
    const page = await request(server.port, target + '/' + choice, { headers: { Accept: 'text/html' } });
    assert.equal(page.status, 200, 'Expected a confirmation review page');
    assert.equal(await api.status(id), 'pending', 'GET must not decide');
    await unchanged();
    // Ensure the form is really there; extraction is only for --self-test.
    // Never submit this form in interactive mode.
    const field = [...page.text.matchAll(/<input\b[^>]*>/gi)].map(m => m[0])
      .find(tag => /\bname=["']nonce["']/i.test(tag));
    const nonce = field?.match(/\bvalue=["']([a-f0-9]{64})["']/i)?.[1];
    assert.ok(nonce, 'Confirmation page missing its nonce field; refusing legacy one-tap approval.');
    const form = token => {
      const body = new URLSearchParams({ nonce: token, decision: choice }).toString();
      return request(server.port, target, { method: 'POST', body,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } });
    };
    if (SELF_TEST) {
      const head = await request(server.port, target + '/' + choice, { method: 'HEAD' });
      assert.ok(head.status >= 400, 'Unexpected method should be rejected');
      const wrong = await form((nonce[0] === '0' ? '1' : '0') + nonce.slice(1));
      assert.ok(wrong.status >= 400, 'Bad form nonce must fail');
      assert.equal(await api.status(id), 'pending');
      await unchanged();
      const submitted = await form(nonce);
      assert.equal(submitted.status, 200, 'Valid review form expected');
      assert.equal((await form(nonce)).status, 409, 'Terminal receipt may not be replayed');
      console.log('  GET/HEAD/wrong nonce: no release. Form submitted once; replay refused.');
    } else {
      console.log('  Opening a review link never decides. Copy this temporary local URL into your browser:');
      console.log('  http://' + HOST + ':' + server.port + target);
      console.log('  Review the actual rule and choose ' + (choice === 'no' ? 'DENY' : 'APPROVE') + ' for this beat. You are free to decline or cancel.');
      console.log('  Waiting for your decision (up to 10 minutes; Ctrl+C to cancel).');
      const deadline = Date.now() + 600000;
      let state;
      do {
        await delay(700);
        state = await api.status(id);
        if (state !== 'pending' && state !== 'running') break;
      } while (Date.now() < deadline);
      assert.ok(state !== 'pending' && state !== 'running', 'No decision before timeout');
    }
    const state = await api.status(id);
    if (state !== (choice === 'no' ? 'denied' : 'done'))
      throw new Error('This beat ended as ' + state + '. Lab stopped; no real data or tools changed.');
  }

  step(3, 'Decline the first proposal');
  const declined = await propose();
  await human(declined, 'no');
  await unchanged();
  console.log('  pending → denied. Registry unchanged; no recipe file.');

  step(4, 'Review a fresh proposal and run a real new tool');
  const accepted = await propose();
  assert.notEqual(accepted, declined);
  await human(accepted, 'yes');
  assert.equal(await api.has(TOOL), true);
  const bytes = fs.readFileSync(file, 'utf8');
  assert.equal(bytes, JSON.stringify({ version: 1, name, steps }) + '\n', 'Persist only the approved rule');
  const unseen = { text: '  Upload artifact  \r\nCheck release\r\nUpload artifact' };
  const expected = '- [ ] Upload artifact\n- [ ] Check release';
  assert.equal(await api.call(TOOL, unseen), expected);
  console.log('  pending → done. Newly discovered ' + TOOL + ' applied to unseen input:');
  console.log(expected);

  step(5, 'Restart cleanly, discover and reuse');
  server.offline();
  await stop();
  server = await start(root, caller, reviewer);
  api = client(server.port, caller);
  await api.connect();
  assert.equal(await api.has(TOOL), true);
  assert.equal(await api.call(TOOL, unseen), expected);
  assert.equal(fs.readFileSync(file, 'utf8'), bytes);
  await recall();
  server.offline();
  console.log('\nPASS: linked decision → conflict → denial → confirmed approval → unseen run → restart.');
}

async function main() {
  if (process.argv.slice(2).some(arg => arg !== '--self-test'))
    throw new Error('Usage: node scripts/judge-lab.js [--self-test]');
  if (!SELF_TEST && !process.stdout.isTTY)
    throw new Error('Use an interactive local terminal, or --self-test for CI (no credential URLs printed).');
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-judge-'));
  try {
    fs.writeFileSync(path.join(root, 'empty.env'), '', { flag: 'wx', mode: 0o600 });
    await lab(root);
  } finally {
    await stop();
    fs.rmSync(root, { recursive: true, force: true });
    root = null;
  }
}
main().catch(err => {
  // Assertions may contain actual values; this lab intentionally prints only
  // an error message, never a full stack, env, request object or response URL.
  console.error('LAB STOPPED:', err.message);
  process.exitCode = 1;
});
