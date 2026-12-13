'use strict';
// Optional mirror for approved, trusted JavaScript. One versioned Redis
// hash means each add/remove is one command, independent of the old
// unsigned key space. Validate all records before installing any of them.
const fs = require('node:fs');
const path = require('node:path');
const { createHmac, timingSafeEqual } = require('node:crypto');
const remote = require('./upstash');

const ordered = remote.serial();
const hashKey = () => (process.env.OCTO_ARMS_ARMS_INDEX_KEY || 'octo_arms_arms_index') + ':signed:v1';

function configured() {
  const env = process.env;
  const key = env.OCTO_ARMS_ARM_SIGNING_KEY || '';
  return remote.configured() && env.OCTO_ARMS_TRUSTED_JS === '1' && key.trim().length >= 32 &&
    ![env.OCTO_ARMS_SECRET, env.OCTO_ARMS_APPROVE_SECRET, env.UPSTASH_REDIS_REST_TOKEN].includes(key);
}

function signature(hash, name, code) {
  return createHmac('sha256', process.env.OCTO_ARMS_ARM_SIGNING_KEY)
    .update(JSON.stringify(['octo-arm/v1', hash, name])).update('\0').update(code, 'utf8').digest();
}

async function push(name, code) {
  if (!configured()) return false;
  const { validateCustomName, scanCode } = require('./selfdev');
  validateCustomName(name);
  scanCode(code);
  const hash = hashKey();
  const signed = signature(hash, name, code).toString('hex') + ':' + code;
  return ordered(async () => {
    const result = await remote.command(['HSET', hash, name, signed]);
    if (result !== 0 && result !== 1) throw new Error('Arm mirror write failed');
    return true;
  });
}

async function remove(name) {
  if (!configured()) return false;
  require('./selfdev').validateCustomName(name);
  const hash = hashKey();
  return ordered(async () => {
    const result = await remote.command(['HDEL', hash, name]);
    if (result !== 0 && result !== 1) throw new Error('Arm mirror removal failed');
    return true;
  });
}

function entries(result) {
  // HGETALL may be returned as an alternating list or an object.
  if (Array.isArray(result) && result.length % 2 === 0 && result.length <= 256) {
    const pairs = [];
    for (let i = 0; i < result.length; i += 2) pairs.push([result[i], result[i + 1]]);
    return pairs;
  }
  if (result && typeof result === 'object' && !Array.isArray(result) && Object.keys(result).length <= 128) {
    return Object.entries(result);
  }
  throw new Error('Invalid arm mirror index or more than 128 arms');
}

async function pull(armsDir) {
  if (!configured()) return 0;
  const { validateCustomName, scanCode } = require('./selfdev'); // avoid circular import during startup
  const hash = hashKey();
  const pairs = entries(await remote.command(['HGETALL', hash]));
  const seen = new Set();
  const files = [];
  for (const [name, signed] of pairs) {
    // Avoid including untrusted reply text in server logs.
    try { validateCustomName(name); }
    catch { throw new Error('Invalid or reserved arm name in mirror'); }
    if (seen.has(name) || typeof signed !== 'string' || !/^[0-9a-f]{64}:/.test(signed)) {
      throw new Error('Invalid or unsigned arm in mirror');
    }
    seen.add(name);
    const code = signed.slice(65);
    const mac = Buffer.from(signed.slice(0, 64), 'hex');
    if (!timingSafeEqual(mac, signature(hash, name, code))) throw new Error('Arm signature check failed');
    try { scanCode(code); }
    catch { throw new Error('Signed arm does not meet current review rules'); }

    const file = path.join(armsDir, name + '.js');
    const local = fs.lstatSync(file, { throwIfNoEntry: false });
    if (local) {
      if (!local.isFile() || !fs.readFileSync(file).equals(Buffer.from(code, 'utf8'))) {
        throw new Error('Arm mirror conflicts with a local file');
      }
    } else {
      files.push({ file, code });
    }
  }
  const created = [];
  try {
    for (const { file, code } of files) {
      remote.install(file, code);
      created.push(file);
    }
  } catch (error) {
    for (const file of created) fs.rmSync(file, { force: true });
    throw error;
  }
  return created.length;
}

module.exports = { configured, push, pull, remove };
