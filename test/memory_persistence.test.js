'use strict';
// The real-world claim this test exists to check: "if the host wipes its
// disk between restarts (a free-tier container spinning down), memory
// saved before the wipe is still there after the next restart, as long as
// UPSTASH_REDIS_REST_URL/TOKEN are set." It proves that end to end by
// spawning server.js twice against two *different* local memory files
// (standing in for "the disk got wiped") but the same fake Upstash store.
const { test, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const http = require('node:http');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-arms-persist-'));
const store = new Map();
let fakeUpstash;
let children = [];

function startChild(memoryFile, port) {
  const SECRET = crypto.randomBytes(24).toString('hex');
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env,
      OCTO_ARMS_SECRET: SECRET,
      OCTO_ARMS_PORT: String(port),
      OCTO_ARMS_MEMORY_FILE: memoryFile,
      OCTO_ARMS_ENV: path.join(DIR, 'none.env'),
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:' + fakeUpstash.address().port,
      UPSTASH_REDIS_REST_TOKEN: 'test-token',
      OCTO_ARMS_MEMORY_KEY: 'persist-test',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  children.push(child);
  const ready = new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { if (String(d).includes('Octo-Arms ready')) resolve(); });
    child.on('exit', (c) => reject(new Error('server exited early: ' + c)));
    setTimeout(() => reject(new Error('server did not start')), 5000);
  });
  return { child, SECRET, ready };
}

async function rpc(port, secret, method, params) {
  const r = await fetch('http://127.0.0.1:' + port + '/mcp/' + secret, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return r.json();
}
const call = async (port, secret, name, args) => (await rpc(port, secret, 'tools/call', { name, arguments: args })).result;
const text = (res) => res.content[0].text;

after(() => { for (const c of children) c.kill(); fakeUpstash.close(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('memory survives a simulated spin-down: second instance, fresh local disk, same remote store', async () => {
  fakeUpstash = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const [cmd, key, value] = JSON.parse(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (cmd === 'SET') { store.set(key, value); return res.end(JSON.stringify({ result: 'OK' })); }
      if (cmd === 'GET') { return res.end(JSON.stringify({ result: store.has(key) ? store.get(key) : null })); }
      res.end(JSON.stringify({ error: 'unknown command' }));
    });
  });
  await new Promise((r) => fakeUpstash.listen(0, '127.0.0.1', r));

  // "Instance 1": saves something, then is killed (simulating spin-down).
  const file1 = path.join(DIR, 'instance1', 'memory.json');
  const inst1 = startChild(file1, 34500);
  await inst1.ready;
  const saved = await call(34500, inst1.SECRET, 'memory_save', { type: 'note', title: 'Survives a restart', summary: 'Written by instance 1, before the simulated spin-down.' });
  assert.match(text(saved), /Saved: m1/);
  inst1.child.kill();
  await new Promise((r) => inst1.child.on('exit', r));

  // "Instance 2": a brand-new local disk (different directory, nothing in
  // it) — this is the stand-in for a free-tier host that wiped its
  // filesystem. Same fake Upstash store as instance 1 used.
  const file2 = path.join(DIR, 'instance2', 'memory.json');
  assert.ok(!fs.existsSync(file2), 'instance 2 must start with nothing on local disk');
  const inst2 = startChild(file2, 34501);
  await inst2.ready;

  const found = await call(34501, inst2.SECRET, 'memory_search', { query: 'restart' });
  assert.match(text(found), /m1 \[note\] Survives a restart/, 'the node saved by instance 1 must be visible to instance 2');
  inst2.child.kill();
});
