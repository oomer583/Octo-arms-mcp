'use strict';
// Optional remote backing store for the memory file.
//
// Why this exists: on a free-tier container host (Render free, and most
// other free container platforms) the filesystem is wiped every time the
// instance restarts or spins down from inactivity. The memory graph is
// the whole point of Octo-Arms's memory_* tools, so losing it on every
// restart defeats them. This module lets the memory file be mirrored to
// Upstash's free Redis REST API (https://upstash.com) — a plain HTTPS
// call, no SDK, no new dependency, consistent with the zero-dependency
// design of the rest of this server.
//
// Disabled by default. Enabled only when both UPSTASH_REDIS_REST_URL and
// UPSTASH_REDIS_REST_TOKEN are set. Someone running Octo-Arms on their own
// always-on machine (a real disk) never needs this.
const fs = require('fs');
const path = require('path');

const URL_ = process.env.UPSTASH_REDIS_REST_URL || '';
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const KEY = process.env.OCTO_ARMS_MEMORY_KEY || 'octo_arms_memory';

function configured() {
  return Boolean(URL_ && TOKEN);
}

async function command(args) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error('Upstash ' + args[0] + ' failed: ' + (data.error || res.status));
  return data.result;
}

// Pulls the last saved snapshot down into localFile, if the host is
// configured and a snapshot exists. Returns true if it restored something.
// Call this once at startup, before the server starts accepting requests.
async function pull(localFile) {
  if (!configured()) return false;
  const result = await command(['GET', KEY]);
  if (!result) return false;
  fs.mkdirSync(path.dirname(localFile), { recursive: true });
  fs.writeFileSync(localFile, result, 'utf8');
  return true;
}

// Pushes the current graph (already-serialized JSON text) up as one blob.
// The caller treats this as fire-and-forget: the local file is always the
// first, synchronous write, so a failed push here never loses data the
// caller already has in hand, it just means the next restart won't see it.
async function push(text) {
  if (!configured()) return false;
  await command(['SET', KEY, text]);
  return true;
}

module.exports = { configured, pull, push };
