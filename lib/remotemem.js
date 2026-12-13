'use strict';
// Optional graph mirror. A local graph is authoritative. Restore only onto
// an empty disk, after checking the whole snapshot, never a partial graph.
const fs = require('node:fs');
const { configured, command, serial, install } = require('./upstash');

const key = () => process.env.OCTO_ARMS_MEMORY_KEY || 'octo_arms_memory';
const MAX_BYTES = 4 * 1024 * 1024;
const TYPES = ['event', 'project', 'decision', 'idea', 'person', 'note'];
const ordered = serial();

function validateSnapshot(text) {
  const invalid = () => { throw new Error('Invalid remote memory snapshot'); };
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_BYTES) invalid();
  let graph;
  try { graph = JSON.parse(text); }
  catch { invalid(); }
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const field = (value, limit) => typeof value === 'string' && value.trim() && value.length <= limit;
  if (!record(graph) || !record(graph.nodes) || !Array.isArray(graph.links) ||
      !Number.isSafeInteger(graph.counter) || graph.counter < 0 || graph.counter >= Number.MAX_SAFE_INTEGER) invalid();
  for (const [id, node] of Object.entries(graph.nodes)) {
    if (!/^m[1-9]\d*$/.test(id) || Number(id.slice(1)) > graph.counter ||
        !record(node) || node.id !== id || !TYPES.includes(node.type) ||
        !field(node.title, 120) || !field(node.summary, 1500) ||
        !Array.isArray(node.tags) || node.tags.length > 10 || node.tags.some(tag => typeof tag !== 'string') ||
        typeof node.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(node.date) ||
        !field(node.created, 64)) invalid();
  }
  const known = id => typeof id === 'string' && Object.hasOwn(graph.nodes, id);
  for (const link of graph.links) {
    if (!record(link) || !known(link.from) || !known(link.to) || !field(link.relation, 60)) invalid();
  }
}

// After a failed cold read, an empty local graph must not replace the only
// remote copy. Reconcile local changes before restarting this process.
let paused = false;
async function pull(localFile) {
  if (!configured() || fs.existsSync(localFile)) return false;
  try {
    const result = await command(['GET', key()]);
    if (result !== null) {
      validateSnapshot(result);
      install(localFile, result);
    }
    paused = false;
    return result !== null;
  } catch (error) {
    paused = true;
    throw error;
  }
}

// Keep at most one waiting snapshot in memory while a SET is in flight.
// Every newer snapshot includes the latest local changes. Callers sharing
// a waiting slot all observe the outcome of that slot's final write.
let waiting;
async function push(text) {
  if (!configured()) return false;
  if (paused) throw new Error('Memory mirror paused after a failed restore. See docs/persistence.md.');
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_BYTES) throw new Error('Memory mirror exceeds 4 MiB');
  if (waiting) {
    waiting.text = text;
    return waiting.done;
  }
  const slot = { text };
  waiting = slot;
  slot.done = ordered(async () => {
    waiting = null;
    if (await command(['SET', key(), slot.text]) !== 'OK') throw new Error('Memory mirror write failed');
    return true;
  });
  return slot.done;
}

module.exports = { configured, pull, push };
