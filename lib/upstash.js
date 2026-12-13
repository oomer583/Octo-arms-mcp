'use strict';
// Shared transport for the two optional, single-writer mirrors. Resolve env
// at call time so a .env loaded after require() is still respected.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_RESPONSE = 16 * 1024 * 1024;

function configured() {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

async function command(args) {
  let url;
  try { url = new URL(process.env.UPSTASH_REDIS_REST_URL); }
  catch { throw new Error('Invalid Upstash URL'); }
  const loopback = url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname);
  if ((!loopback && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) {
    throw new Error('Upstash requires HTTPS and a URL without credentials, query or fragment');
  }

  const signal = AbortSignal.timeout(5000);
  const label = 'Upstash ' + args[0];
  let data;
  try {
    const res = await fetch(url, {
      method: 'POST', redirect: 'error', signal,
      headers: {
        Authorization: 'Bearer ' + process.env.UPSTASH_REDIS_REST_TOKEN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error();
    }
    // Bound the decoded reply even if Content-Length is missing or compressed.
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.byteLength;
      if (size > MAX_RESPONSE) throw new Error();
      chunks.push(chunk);
    }
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    // The server logs this message. Never include raw responses, keys, or request data.
    throw new Error(label + (signal.aborted ? ' timed out' : ' failed'));
  }
  if (!data || data.error || !Object.hasOwn(data, 'result')) throw new Error(label + ' failed');
  return data.result;
}

// A failed job rejects its own promise without poisoning later jobs.
function serial() {
  let tail = Promise.resolve();
  return (job) => {
    const result = tail.then(job);
    tail = result.catch(() => {});
    return result;
  };
}

// Install a complete file only into an absent path. No replace, even if
// the destination appeared during a fetch. Temp files cannot load as JS.
function install(file, content) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, '.' + randomUUID() + '.tmp');
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, content, 'utf8'); }
    finally { fs.closeSync(fd); }
    fs.linkSync(tmp, file);
  } finally {
    try { fs.rmSync(tmp, { force: true }); }
    catch { console.error('Could not remove a temporary file. Check directory permissions.'); }
  }
}

module.exports = { configured, command, serial, install };
