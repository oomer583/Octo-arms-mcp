'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');
const crypto = require('node:crypto');

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'octa-arms-vid-'));
const VIDS = path.join(DIR, 'videos');
const SECRET = crypto.randomBytes(24).toString('hex');
const PORT = 36000 + Math.floor(Math.random() * 900);
let fake, svc, svcPort, child;
const seen = [];

async function call(name, args) {
  const r = await fetch('http://127.0.0.1:' + PORT + '/mcp/' + SECRET, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  return (await r.json()).result;
}

before(async () => {
  fs.mkdirSync(VIDS);
  fake = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => {
      seen.push({ auth: req.headers.authorization, body: JSON.parse(b) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ transcript: { lang: 'en', content: [{ offset: 65000, text: 'hello there' }] }, collage: '12.0\n' + 'QUJD'.repeat(60) }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, OCTA_ARMS_SECRET: SECRET, OCTA_ARMS_PORT: String(PORT), OCTA_ARMS_ENV: path.join(DIR, 'none'), OCTA_ARMS_HOME: path.join(DIR, 'h'),
      OCTA_ARMS_MEMORY_FILE: path.join(DIR, 'm.json'), OCTA_ARMS_VIDEO_SERVICE_URL: 'http://127.0.0.1:' + fake.address().port + '/', OCTA_ARMS_VIDEO_SERVICE_TOKEN: 'tok123' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { if (String(d).includes('Octa-Arms ready')) resolve(); });
    child.on('exit', (c) => reject(new Error('exit ' + c)));
    setTimeout(() => reject(new Error('timeout')), 5000);
  });
});
after(() => { child && child.kill(); fake && fake.close(); svc && svc.close(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('video_watch sends the source, formats the transcript and returns the contact sheet', async () => {
  const res = await call('video_watch', { source: 'clip.mp4' });
  assert.deepStrictEqual(seen[0].body, { source: 'clip.mp4' });
  assert.strictEqual(seen[0].auth, 'Bearer tok123');
  assert.match(res.content[0].text, /\[01:05\] hello there/);
  assert.match(res.content[0].text, /Length: 12\.0 s/);
  assert.strictEqual(res.content[1].type, 'image');
  assert.strictEqual(res.content[1].mimeType, 'image/jpeg');
});

test('video_watch can send the source under another field name', async () => {
  const arm = require('../arms/video.js');
  const before = seen.length;
  process.env.OCTA_ARMS_VIDEO_SERVICE_URL = 'http://127.0.0.1:' + fake.address().port + '/';
  process.env.OCTA_ARMS_VIDEO_SERVICE_FIELD = 'url';
  try {
    await arm.tools[0].handler({ source: 'clip.mp4' });
    assert.deepStrictEqual(seen[before].body, { url: 'clip.mp4' });
    process.env.OCTA_ARMS_VIDEO_SERVICE_FIELD = 'bad field!';
    await assert.rejects(arm.tools[0].handler({ source: 'clip.mp4' }), /plain field name/);
  } finally { delete process.env.OCTA_ARMS_VIDEO_SERVICE_FIELD; delete process.env.OCTA_ARMS_VIDEO_SERVICE_URL; }
});

test('video_watch validates input', async () => {
  assert.strictEqual((await call('video_watch', { source: '  ' })).isError, true);
  assert.strictEqual((await call('video_watch', { source: 'x'.repeat(2001) })).isError, true);
});

test('reference service: real ffmpeg contact sheet, subtitles, and folder limits', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const mk = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=320x180:rate=10', '-pix_fmt', 'yuv420p', path.join(VIDS, 'demo.mp4')]);
  assert.strictEqual(mk.status, 0);
  fs.writeFileSync(path.join(VIDS, 'demo.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHello <i>world</i>\n\n2\n00:00:02,500 --> 00:00:03,000\nSecond line\n');
  fs.writeFileSync(path.join(DIR, 'secret.mp4'), 'not allowed');
  try { fs.symlinkSync(path.join(DIR, 'secret.mp4'), path.join(VIDS, 'escape.mp4')); } catch { /* Windows without symlink rights */ }
  process.env.VIDEO_SERVICE_DIRS = VIDS;
  delete require.cache[require.resolve('../examples/local-video-service')];
  svc = require('../examples/local-video-service').server;
  await new Promise((r) => svc.listen(0, '127.0.0.1', r));
  svcPort = svc.address().port;
  const ask = (source) => fetch('http://127.0.0.1:' + svcPort + '/', { method: 'POST', body: JSON.stringify({ source }) });

  const ok = await ask('demo.mp4');
  assert.strictEqual(ok.status, 200);
  const j = await ok.json();
  assert.ok(parseFloat(j.collage.split('\n')[0]) > 2.5);
  const jpeg = Buffer.from(j.collage.split('\n')[1], 'base64');
  assert.strictEqual(jpeg[0], 0xff); assert.strictEqual(jpeg[1], 0xd8);
  assert.deepStrictEqual(j.transcript.content, [{ offset: 1000, text: 'Hello world' }, { offset: 2500, text: 'Second line' }]);

  for (const bad of ['../secret.mp4', 'escape.mp4', 'demo.srt', path.join(DIR, 'secret.mp4'), 'nope.mp4']) {
    assert.strictEqual((await ask(bad)).status, 400, bad);
  }
});
