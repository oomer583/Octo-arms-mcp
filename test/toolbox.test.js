'use strict';
// Tests the install pipeline with fake downloads: no network, no real archives.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let toolbox;
beforeEach(() => {
  process.env.OCTO_ARMS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-arms-tb-'));
  delete require.cache[require.resolve('../lib/toolbox')];
  toolbox = require('../lib/toolbox');
});

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const resp = (status, body, headers = {}) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  arrayBuffer: async () => Buffer.from(body || ''),
});

// A fake GitHub: serves one archive and its checksum.
function fakeFetch({ archive = Buffer.from('zip-bytes'), sum, hosts = [] } = {}) {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const u = new URL(url);
    if (u.pathname.endsWith('/releases/latest')) return resp(302, '', { location: 'https://github.com/denoland/deno/releases/tag/v9.9.9' });
    if (u.pathname.endsWith('.sha256sum')) return resp(200, (sum ?? sha(archive)) + '  deno.zip\n');
    if (u.pathname.includes('/releases/download/')) return resp(200, archive);
    return resp(404, '');
  };
  f.calls = calls;
  return f;
}
const goodDeps = (fetch, reported = '9.9.9') => ({
  fetch,
  extract: async (_zip, out) => fs.writeFileSync(path.join(out, toolbox.REGISTRY.deno.bin), 'fake'),
  probe: async () => reported,
});

test('installs the latest version, keeps the old one, rolls back', async () => {
  const f = fakeFetch();
  assert.match(await toolbox.install('deno', undefined, goodDeps(f)), /Installed deno 9\.9\.9/);
  assert.ok(toolbox.toolBin('deno').includes(path.join('deno', '9.9.9')));
  assert.match(await toolbox.install('deno', '9.9.8', goodDeps(fakeFetch(), '9.9.8')), /Installed deno 9\.9\.8/);
  assert.ok(toolbox.toolBin('deno').includes('9.9.8'));
  assert.match(toolbox.rollback('deno'), /back on 9\.9\.9/);
  assert.ok(toolbox.toolBin('deno').includes('9.9.9'));
});

test('a wrong checksum installs nothing', async () => {
  await assert.rejects(toolbox.install('deno', '9.9.9', goodDeps(fakeFetch({ sum: 'a'.repeat(64) }))), /Checksum mismatch/);
  assert.strictEqual(toolbox.toolBin('deno'), null);
  assert.ok(!fs.existsSync(path.join(toolbox.toolsDir(), 'deno', '9.9.9')));
});

test('a program that reports another version is not switched to', async () => {
  await assert.rejects(toolbox.install('deno', '9.9.9', goodDeps(fakeFetch(), '1.0.0')), /reports version 1\.0\.0/);
  assert.strictEqual(toolbox.toolBin('deno'), null);
});

test('downloads are limited to official hosts, also after redirects', async () => {
  const evil = async (url) => resp(302, '', { location: 'https://evil.example/pkg.zip' });
  await assert.rejects(toolbox.install('deno', '9.9.9', { fetch: evil }), /Blocked download host: evil\.example/);
  const http = async () => resp(302, '', { location: 'http://github.com/x' });
  await assert.rejects(toolbox.getAllowed('https://github.com/a', http, 1000), /Blocked download host/);
});

test('bad input is refused', async () => {
  await assert.rejects(toolbox.install('rm', undefined, { fetch: fakeFetch() }), /Unknown tool/);
  await assert.rejects(toolbox.install('deno', '1.2', { fetch: fakeFetch() }), /Version must look like/);
  assert.throws(() => toolbox.rollback('deno'), /no previous version/);
});
