'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { once } = require('node:events');
const { spawnSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SETUP = path.join(__dirname, '..', 'scripts', 'setup.js');
function temporaryDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-arms-setup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const run = (dir) => spawnSync(process.execPath, [SETUP, '--dir', dir], { encoding: 'utf8' });

test('setup creates .env with two different secrets and does not overwrite it', t => {
  const dir = temporaryDir(t);
  const first = run(dir);
  assert.strictEqual(first.status, 0);
  const env = fs.readFileSync(path.join(dir, '.env'), 'utf8');
  const secret = env.match(/^OCTO_ARMS_SECRET=([0-9a-f]{48})$/m)[1];
  const approve = env.match(/^OCTO_ARMS_APPROVE_SECRET=([0-9a-f]{48})$/m)[1];
  assert.notStrictEqual(secret, approve);
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(dir, '.env')).mode & 0o077, 0, 'only the owner may read .env');
  assert.match(first.stdout, /3333\/mcp/);
  for (const token of [secret, approve]) assert.ok(!(first.stdout + first.stderr).includes(token));

  const second = run(dir);
  assert.match(second.stdout, /already exists/);
  assert.strictEqual(fs.readFileSync(path.join(dir, '.env'), 'utf8'), env);
});

test('the generated .env is enough to start an isolated server', async t => {
  const dir = temporaryDir(t);
  assert.strictEqual(run(dir).status, 0);
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: dir,
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      OCTO_ARMS_ENV: path.join(dir, '.env'), OCTO_ARMS_PORT: '0',
      OCTO_ARMS_ARMS: 'memory,approval,recipes',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const closed = once(child, 'close');
  try {
    const [ready] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    assert.match(String(ready), /Octo-Arms ready on 127\.0\.0\.1:\d+ with 11 tools/);
  } finally {
    child.kill();
    await closed;
  }
});
