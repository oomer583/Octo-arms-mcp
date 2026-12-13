'use strict';
// Optional remote backing store for recipes approved via recipe_propose - the same
// idea as lib/remotearms.js (self-added arms) and lib/remotemem.js (memory), for the
// same reason: a free-tier container host wipes the disk on restart, and an approved
// recipe only lives in data/recipes/<name>.json. Mirrors each recipe record to
// Upstash's Redis REST API and restores them at startup. No SDK, no new dependency.
//
// Disabled unless both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are set
// (one Upstash database backs memory, arms and recipes).
//
// Restoring never trusts the remote copy blindly: a record is written back to disk
// only if its name is a valid recipe name and its content is exactly the canonical
// {version, name, steps} line with steps from the fixed operation list. Anything else
// is skipped, so a tampered store cannot place a file outside the recipes directory
// or smuggle in anything that is not a plain recipe.
const fs = require('fs');
const path = require('path');
const synthesis = require('./synthesis');

const URL_ = process.env.UPSTASH_REDIS_REST_URL || '';
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const INDEX_KEY = process.env.OCTO_ARMS_RECIPES_INDEX_KEY || 'octo_arms_recipes_index';
const keyFor = (name) => 'octo_arms_recipe:' + name;
const NAME_RE = /^[a-z][a-z0-9_]{0,30}$/;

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

// True only for the exact canonical record lib/recipes.js writes.
function validRecord(name, raw) {
  if (!NAME_RE.test(String(name)) || typeof raw !== 'string' || raw.length > 512) return false;
  try {
    const item = JSON.parse(raw);
    const steps = synthesis.validSteps(item.steps);
    return steps.length > 0 && raw === JSON.stringify({ version: 1, name, steps }) + '\n';
  } catch {
    return false;
  }
}

// Called after a recipe is installed locally. The local file is already live, so a
// failed push only means the next restart won't see it.
async function push(name, raw) {
  if (!configured()) return false;
  if (!validRecord(name, raw)) throw new Error('Refusing to mirror an invalid recipe record.');
  await command(['SET', keyFor(name), raw]);
  await command(['SADD', INDEX_KEY, name]);
  return true;
}

// Restores every mirrored recipe into dir. Call once at startup, before the first
// reloadArms(). Returns how many records it wrote. Never overwrites a file that is
// already on disk, and skips anything that fails validRecord().
async function pull(dir) {
  if (!configured()) return 0;
  const names = await command(['SMEMBERS', INDEX_KEY]);
  if (!names || !names.length) return 0;
  let restored = 0;
  for (const name of names) {
    const raw = await command(['GET', keyFor(name)]);
    if (!validRecord(name, raw)) continue;
    const file = path.join(dir, name + '.json');
    if (fs.existsSync(file)) continue;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, raw, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    restored++;
  }
  return restored;
}

// Called after a recipe is removed locally, so it does not come back on restart.
async function remove(name) {
  if (!configured()) return false;
  await command(['DEL', keyFor(name)]);
  await command(['SREM', INDEX_KEY, name]);
  return true;
}

module.exports = { configured, push, pull, remove, validRecord };
