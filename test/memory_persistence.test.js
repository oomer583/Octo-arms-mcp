'use strict';
// Cold-start integration test with two real MCP servers and a loopback fake
// store. The first process exits only after its last snapshot reaches Redis.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const http = require('node:http');

async function start(t, envFile, memoryFile) {
  const secret = crypto.randomBytes(24).toString('hex');
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    // No credentials, remote integrations, or local arm config inherited from the developer.
    env: {
      OCTO_ARMS_SECRET: secret,
      OCTO_ARMS_PORT: '0',
      OCTO_ARMS_MEMORY_FILE: memoryFile,
      OCTO_ARMS_ENV: envFile,
      OCTO_ARMS_ARMS: 'memory',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const port = await new Promise((resolve, reject) => {
    let output = '';
    child.stdout.on('data', data => {
      output += data;
      const match = output.match(/Octo-Arms ready on 127\.0\.0\.1:(\d+)/);
      if (match) resolve(match[1]);
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error('Server exited before startup with code ' + code)));
  });
  return {
    async stop() {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    },
    async call(name, args) {
      const response = await fetch('http://127.0.0.1:' + port + '/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + secret },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      });
      const { result } = await response.json();
      assert.ok(result && !result.isError);
      return result.content[0].text;
    },
  };
}

test('a .env-configured mirror brings linked decisions back to a fresh disk', { timeout: 15000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-arms-persist-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let stored = null, signalSaved;
  const saved = new Promise(resolve => { signalSaved = resolve; });
  const mirror = http.createServer(async (req, res) => {
    req.setEncoding('utf8');
    let body = '';
    for await (const chunk of req) body += chunk;
    const [cmd, key, value] = JSON.parse(body);
    if (key !== 'test-graph' || req.headers.authorization !== 'Bearer test-only') {
      res.writeHead(403);
      return res.end();
    }
    if (cmd === 'GET') return res.end(JSON.stringify({ result: stored }));
    if (cmd === 'SET') {
      stored = value;
      res.end(JSON.stringify({ result: 'OK' }));
      if (JSON.parse(value).links.length === 1) signalSaved();
      return;
    }
    res.end(JSON.stringify({ error: 'unknown command' }));
  });
  mirror.listen(0, '127.0.0.1');
  await once(mirror, 'listening');
  t.after(() => { mirror.close(); mirror.closeAllConnections(); });
  const envFile = path.join(dir, 'test.env');
  fs.writeFileSync(envFile, [
    'UPSTASH_REDIS_REST_URL=http://127.0.0.1:' + mirror.address().port,
    'UPSTASH_REDIS_REST_TOKEN=test-only',
    'OCTO_ARMS_MEMORY_KEY=test-graph',
  ].join('\n'));

  const first = await start(t, envFile, path.join(dir, 'one', 'memory.json'));
  assert.match(await first.call('memory_save', {
    type: 'project', title: 'Robotics fair', summary: 'Our school project.',
  }), /Saved: m1/);
  assert.match(await first.call('memory_save', {
    type: 'decision', title: 'Use the side entrance', summary: 'Meet at 8:15 near the café.',
    links: [{ target: 'm1', relation: 'for' }],
  }), /Saved: m2/);
  await saved;
  await first.stop();

  const local = path.join(dir, 'two', 'memory.json');
  assert.equal(fs.existsSync(local), false);
  const second = await start(t, envFile, local);
  const result = await second.call('memory_get', { id: 'm1' });
  assert.match(result, /m1 \[project\] Robotics fair/);
  assert.match(result, /m2 \[decision\] Use the side entrance/);
  assert.match(result, /Meet at 8:15 near the café/);
  assert.equal(fs.readFileSync(local, 'utf8'), stored);
  await second.stop();
});
