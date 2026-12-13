'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { spawnSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SETUP = path.join(__dirname, '..', 'scripts', 'setup.js');
const run = (dir) => spawnSync(process.execPath, [SETUP, '--dir', dir], { encoding: 'utf8' });

test('setup creates .env with two different secrets and does not overwrite it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-arms-setup-'));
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

test('the generated .env is enough to start the server', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-arms-setup-'));
  run(dir);
  const port = 35000 + Math.floor(Math.random() * 900);
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, OCTO_ARMS_ENV: path.join(dir, '.env'), OCTO_ARMS_PORT: String(port), OCTO_ARMS_MEMORY_FILE: path.join(dir, 'm.json'), OCTO_ARMS_HOME: path.join(dir, 'home') },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    await new Promise((resolve, reject) => {
      child.stdout.on('data', (d) => { if (String(d).includes('Octo-Arms ready')) resolve(); });
      child.on('exit', (c) => reject(new Error('exited ' + c)));
      setTimeout(() => reject(new Error('timeout')), 5000);
    });
  } finally { child.kill(); }
});
