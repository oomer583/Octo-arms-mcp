'use strict';
// "Watch" a video: sends it to a video service you run (OCTA_ARMS_VIDEO_SERVICE_URL) and returns a
// timestamped transcript plus a 12-frame contact sheet the model can look at.
// Octa-Arms itself never fetches or downloads videos. What the service does is up to its owner;
// examples/local-video-service.js is a ready one for video files on your own computer.
//
// Service contract: POST {"source": "..."} -> 200   (the field name can be changed with OCTA_ARMS_VIDEO_SERVICE_FIELD)
//   { "transcript": { "lang": "en", "content": [ { "offset": <milliseconds>, "text": "..." } ] },
//     "collage": "<duration in seconds>\n<base64 JPEG, 4 columns x 3 rows>" }
const FRAMES = 12;

const mmss = (ms) => {
  const s = Math.floor(ms / 1000);
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
};

async function watch(source) {
  const url = process.env.OCTA_ARMS_VIDEO_SERVICE_URL || '';
  if (!/^https?:\/\//.test(url)) throw new Error('OCTA_ARMS_VIDEO_SERVICE_URL is not set to an http(s) address.');
  if (typeof source !== 'string' || !source.trim() || source.length > 2000) throw new Error('source is required (2000 characters max).');
  const field = process.env.OCTA_ARMS_VIDEO_SERVICE_FIELD || 'source';
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,30}$/.test(field)) throw new Error('OCTA_ARMS_VIDEO_SERVICE_FIELD must be a plain field name.');
  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  if (process.env.OCTA_ARMS_VIDEO_SERVICE_TOKEN) headers.Authorization = 'Bearer ' + process.env.OCTA_ARMS_VIDEO_SERVICE_TOKEN;
  const r = await fetch(url, { method: 'POST', headers, redirect: 'error', body: JSON.stringify({ [field]: source }), signal: AbortSignal.timeout(300000) });
  const body = await r.text();
  if (!r.ok) throw new Error('Video service error: HTTP ' + r.status + ' ' + body.slice(0, 200));
  let data;
  try { data = JSON.parse(body); } catch { throw new Error('The video service did not return JSON.'); }

  const t = data.transcript || {};
  const text = Array.isArray(t.content)
    ? t.content.map((p) => '[' + mmss(p.offset || 0) + '] ' + p.text).join('\n')
    : String(t.content || '(no transcript)');
  const lines = String(data.collage || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const seconds = parseFloat(lines[0]);
  const image = lines.slice(1).join('');

  let intro = 'Video: ' + source + '\nLanguage: ' + (t.lang || '?');
  if (!isNaN(seconds)) {
    intro += '\nLength: ' + seconds.toFixed(1) + ' s\nContact sheet: ' + FRAMES + ' frames, 4 columns x 3 rows, read left to right then down. ' +
      'Frame N is at about ' + (seconds / FRAMES).toFixed(1) + ' x (N - 0.5) seconds.';
  }
  const out = [{ type: 'text', text: intro + '\n\n--- TRANSCRIPT ---\n' + text }];
  if (image.length > 100) out.push({ type: 'image', data: image, mimeType: 'image/jpeg' });
  else out[0].text += '\n\n(No contact sheet came back, so this rests on the transcript alone.)';
  return out;
}

const tools = [
  {
    name: 'video_watch',
    description: 'Look at a video through the owner\'s video service. Returns a timestamped transcript and a 12-frame contact sheet (4 columns x 3 rows, read left to right then down). Pass the source exactly as the owner gave it, for example a file path. If the transcript and the frames disagree, say so. Read only.',
    inputSchema: { type: 'object', properties: { source: { type: 'string', description: 'What the video service accepts, for example a path to a video file.' } }, required: ['source'] },
    handler: async ({ source }) => watch(source),
  },
];

module.exports = { tools };
