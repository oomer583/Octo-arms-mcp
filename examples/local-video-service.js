'use strict';
// Reference video service for the video_watch tool: video files on YOUR computer only.
// It does not download anything and never touches a website.
//
//   VIDEO_SERVICE_DIRS=/path/to/videos node examples/local-video-service.js
//
// Needs ffmpeg and ffprobe on your PATH. If a subtitle file with the same name sits next to the
// video (movie.mp4 + movie.srt or movie.vtt), it becomes the transcript.
// Env: VIDEO_SERVICE_DIRS (folders it may read, separated by ; on Windows and : elsewhere),
//      VIDEO_SERVICE_PORT (default 3340), VIDEO_SERVICE_TOKEN (optional bearer token).
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const PORT = Number(process.env.VIDEO_SERVICE_PORT) || 3340;
const TOKEN = process.env.VIDEO_SERVICE_TOKEN || '';
const VIDEO_EXT = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v']);
const FRAMES = 12;

const dirs = () => (process.env.VIDEO_SERVICE_DIRS || '').split(path.delimiter).map((s) => s.trim()).filter(Boolean)
  .map((d) => { try { return fs.realpathSync(d); } catch { return null; } }).filter(Boolean);

const run = (file, args) => new Promise((resolve, reject) =>
  execFile(file, args, { timeout: 120000, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (e, out, err) => (e ? reject(new Error(String(err || e.message).slice(0, 300))) : resolve(String(out)))));

function resolveVideo(source) {
  for (const root of dirs()) {
    let real;
    try { real = fs.realpathSync(path.resolve(root, source)); } catch { continue; }
    const rel = path.relative(root, real);
    if (rel.startsWith('..') || path.isAbsolute(rel)) continue; // outside the allowed folder, also via symlinks
    if (VIDEO_EXT.has(path.extname(real).toLowerCase()) && fs.statSync(real).isFile()) return real;
  }
  return null;
}

const toMs = (t) => {
  const m = t.trim().replace(',', '.').match(/(?:(\d+):)?(\d+):(\d+)\.(\d+)/);
  return m ? ((+(m[1] || 0) * 60 + +m[2]) * 60 + +m[3]) * 1000 + Math.round(parseFloat('0.' + m[4]) * 1000) : 0;
};

function readSubtitles(video) {
  const base = video.slice(0, -path.extname(video).length);
  for (const ext of ['.srt', '.vtt']) {
    if (!fs.existsSync(base + ext)) continue;
    const lines = fs.readFileSync(base + ext, 'utf8').replace(/^﻿/, '').split(/\r?\n/);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].includes('-->')) continue;
      const offset = toMs(lines[i].split('-->')[0]);
      const text = [];
      for (i++; i < lines.length && lines[i].trim(); i++) text.push(lines[i].replace(/<[^>]+>/g, '').trim());
      if (text.length) out.push({ offset, text: text.join(' ') });
    }
    return out;
  }
  return [];
}

async function watch(video) {
  const dur = parseFloat(await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video]));
  if (!(dur > 0)) throw new Error('Could not read the video length.');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'octa-arms-video-'));
  try {
    for (let i = 0; i < FRAMES; i++) {
      await run('ffmpeg', ['-y', '-loglevel', 'error', '-ss', (((i + 0.5) * dur) / FRAMES).toFixed(2), '-i', video,
        '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '5', path.join(tmp, 'f' + String(i + 1).padStart(2, '0') + '.jpg')]);
    }
    const sheet = path.join(tmp, 'sheet.jpg');
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '1', '-i', path.join(tmp, 'f%02d.jpg'),
      '-vf', 'tile=4x3', '-frames:v', '1', '-q:v', '5', sheet]);
    return {
      transcript: { lang: '?', content: readSubtitles(video) },
      collage: dur.toFixed(2) + '\n' + fs.readFileSync(sheet).toString('base64'),
    };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

const same = (a, b) => {
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};

const server = http.createServer((req, res) => {
  const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  if (TOKEN && !(req.headers.authorization || '').startsWith('Bearer ') ) return send(401, { error: 'unauthorized' });
  if (TOKEN && !same((req.headers.authorization || '').slice(7), TOKEN)) return send(401, { error: 'unauthorized' });
  if (req.method !== 'POST') return send(405, { error: 'POST only' });
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > 16 * 1024) req.destroy(); });
  req.on('end', async () => {
    try {
      const { source } = JSON.parse(body);
      const video = resolveVideo(String(source || ''));
      if (!video) return send(400, { error: 'That file is not available. Only video files inside VIDEO_SERVICE_DIRS can be used.' });
      send(200, await watch(video));
    } catch (e) { send(500, { error: e.message }); }
  });
});

if (require.main === module) {
  if (!dirs().length) { console.error('Set VIDEO_SERVICE_DIRS to the folder(s) with your videos.'); process.exit(1); }
  server.listen(PORT, '127.0.0.1', () => console.log('Local video service on 127.0.0.1:' + PORT));
}
module.exports = { server };
