'use strict';
// A tool call can propose an action and check its status. Only the human HTTP
// channel can release it. The public id is a receipt, never an authorization.
const crypto = require('node:crypto');
const notify = require('./notify');

const MAX_PENDING = 50;
const MAX_FINISHED = 500;
const pending = new Map();

function ttlMs() {
  const minutes = Number(process.env.OCTO_ARMS_APPROVAL_TTL_MIN);
  return Number.isFinite(minutes) && minutes > 0 && minutes <= 1440
    ? Math.ceil(minutes * 60000) : 600000;
}

function enabled() {
  const a = process.env.OCTO_ARMS_APPROVE_SECRET || '';
  return a.length >= 32 && a !== process.env.OCTO_ARMS_SECRET;
}

function discard(onDiscard) {
  if (!onDiscard) return;
  // Cleanup is best-effort. Failure must never reopen a decided action.
  try { Promise.resolve(onDiscard()).catch(() => {}); } catch { /* already final */ }
}

function finish(entry, state) {
  clearTimeout(entry.timer);
  entry.ended = Date.now();
  entry.state = state;
  if (state !== 'done') discard(entry.onDiscard);
  // Release code, payloads, callbacks and the single-item form credential.
  delete entry.args;
  delete entry.run;
  delete entry.onDiscard;
  delete entry.token;
  delete entry.timer;
}

function sweep() {
  const now = Date.now();
  const completed = [];
  for (const [id, entry] of pending) {
    if (entry.state === 'pending' && entry.expires <= now) finish(entry, 'expired');
    if (entry.ended !== undefined) {
      if (entry.ended + 3600e3 <= now) pending.delete(id);
      else completed.push(id);
    }
  }
  // Keep receipts bounded even on a very busy server.
  for (const id of completed.slice(0, Math.max(0, completed.length - MAX_FINISHED))) pending.delete(id);
}

// onDiscard() releases temporary resources on denial, expiry, failure or refusal
// to queue. Successful commit is responsible for its own cleanup.
function propose(tool, args, run, onDiscard) {
  if (!enabled()) {
    discard(onDiscard);
    throw new Error('Approval gate is not configured. Set OCTO_ARMS_APPROVE_SECRET (32+ chars, different from OCTO_ARMS_SECRET). Gated tools stay off until then.');
  }
  sweep();
  if ([...pending.values()].filter(e => !e.ended).length >= MAX_PENDING) {
    discard(onDiscard);
    throw new Error('Too many active actions. Ask the human to approve or deny some first.');
  }
  let id;
  do { id = crypto.randomBytes(4).toString('hex'); } while (pending.has(id));
  const ttl = ttlMs();
  const summary = tool + ' • ' + id;
  const entry = {
    tool, args, summary, run, onDiscard, state: 'pending', expires: Date.now() + ttl,
    token: crypto.randomBytes(32).toString('hex'),
  };
  // Expire staged files even if no one requests status and the service goes idle.
  entry.timer = setTimeout(() => {
    if (entry.state === 'pending') finish(entry, 'expired');
  }, ttl).unref();
  pending.set(id, entry);
  notify.approvalNeeded(id, tool).catch(() => {});
  return 'NOT EXECUTED. Waiting for human approval (id ' + id + ', expires ' +
    new Date(entry.expires).toISOString() + '). Tell the human to open /review/' + id +
    ' on their own Octo-Arms server. Never request the approval secret. Do not retry. ' +
    'Check approval_status with this id for the outcome.';
}

function status(id) {
  sweep();
  const e = pending.get(String(id));
  if (!e) return { state: 'unknown' };
  return { state: e.state, summary: e.summary, result: e.result };
}

// Only the authenticated human channel reads full arguments or issues form tokens.
function detail(id) {
  sweep();
  const e = pending.get(String(id));
  if (!e) return { state: 'unknown' };
  return { tool: e.tool, args: e.args, state: e.state, result: e.result, expires: new Date(e.expires).toISOString() };
}

function reviewToken(id) {
  sweep();
  const e = pending.get(id);
  return e?.state === 'pending' ? e.token : undefined;
}

function list() {
  sweep();
  return [...pending].filter(([, e]) => e.state === 'pending')
    .map(([id, e]) => ({ id, summary: e.summary, expires: new Date(e.expires).toISOString() }));
}

async function decide(id, approve) {
  sweep();
  const e = pending.get(id);
  if (!e) return { ok: false, error: 'unknown id' };
  if (e.state !== 'pending') return { ok: false, error: 'already ' + e.state };
  if (!approve) {
    finish(e, 'denied');
    return { ok: true, state: 'denied' };
  }
  e.state = 'running'; // reserve synchronously, before the first await
  try {
    const out = await e.run();
    e.result = Array.isArray(out) ? JSON.stringify(out) : String(out);
    finish(e, 'done');
  } catch (err) {
    e.result = 'Error: ' + (err?.message || 'action failed');
    finish(e, 'failed');
  }
  return { ok: true, state: e.state, result: e.result };
}

module.exports = { enabled, propose, status, detail, reviewToken, list, decide };
