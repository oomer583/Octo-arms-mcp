'use strict';
// Optional remote backing store for arms added at runtime via feature_propose.
//
// Why this exists: lib/remotemem.js already solved this problem for memory.json,
// because a free-tier container host (Render free, and most other free container
// platforms) wipes the filesystem on every restart or spin-down-from-inactivity.
// The same wipe deletes any arm written by feature_propose's commit() - only files
// baked into the git-built Docker image survive that cycle. Built-in arms are fine
// either way (they come back from the image); self-added arms are not, so this
// module mirrors just those to Upstash's free Redis REST API, the same way
// remotemem.js mirrors memory.json - a plain HTTPS call, no SDK, no new dependency.
//
// Disabled by default. Enabled only when both UPSTASH_REDIS_REST_URL and
// UPSTASH_REDIS_REST_TOKEN are set (the same two variables remotemem.js uses -
// one Upstash database backs both). Someone running Octo-Arms on their own
// always-on machine (a real disk) never needs this.
const fs = require('fs');
const path = require('path');

const URL_ = process.env.UPSTASH_REDIS_REST_URL || '';
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const INDEX_KEY = process.env.OCTO_ARMS_ARMS_INDEX_KEY || 'octo_arms_arms_index';
const keyFor = (name) => 'octo_arms_arm:' + name;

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

// Called from selfdev.commit(), right after it writes arms/<name>.js locally.
// Fire-and-forget from the caller's side: the local file is already written and
// already live (reloadArms() picks it up), so a failed push here only means the
// NEXT restart won't see it - it never loses what's already on disk and in memory.
async function push(name, code) {
  if (!configured()) return false;
  await command(['SET', keyFor(name), code]);
  await command(['SADD', INDEX_KEY, name]);
  return true;
}

// Restores every previously-pushed arm into armsDir, if the host is configured.
// Call this once at startup, before loadArms() first reads the directory (see
// server.js's bootstrapArms()). Returns how many files it restored. Safe to
// overwrite: these keys only ever hold self-added arms, never a built-in one,
// so there's nothing here that could clobber a file that shipped in the image.
async function pull(armsDir) {
  if (!configured()) return 0;
  const names = await command(['SMEMBERS', INDEX_KEY]);
  if (!names || !names.length) return 0;
  let restored = 0;
  for (const name of names) {
    const code = await command(['GET', keyFor(name)]);
    if (!code) continue; // index says it exists but the value expired/was never set - skip, don't write empty
    fs.mkdirSync(armsDir, { recursive: true });
    fs.writeFileSync(path.join(armsDir, name + '.js'), code, 'utf8');
    restored++;
  }
  return restored;
}

// Called when an arm is removed (e.g. a smoke-test cleanup, or a future delete
// tool), so a denied/removed arm doesn't come back from the remote store on the
// next restart. Not currently wired to anything destructive in this repo.
async function remove(name) {
  if (!configured()) return false;
  await command(['DEL', keyFor(name)]);
  await command(['SREM', INDEX_KEY, name]);
  return true;
}

module.exports = { configured, push, pull, remove };
