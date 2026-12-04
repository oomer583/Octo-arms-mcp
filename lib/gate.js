'use strict';
// Approval gate: a tool that changes something in the real world does not run when the
// model calls it. It is parked as a pending action. Only a human, using a SEPARATE secret
// (OCTA_ARMS_APPROVE_SECRET) on a SEPARATE endpoint (/approve/<secret>), can release it.
// The model only holds OCTA_ARMS_SECRET, so it cannot approve its own actions.
//
// Fails closed: without a valid approve secret, gated tools refuse to run at all.
const crypto = require('crypto');

const MAX_PENDING = 50;
const pending = new Map(); // id -> { tool, summary, run, state, expires, result }

const ttlMs = () => (Number(process.env.OCTA_ARMS_APPROVAL_TTL_MIN) || 10) * 60 * 1000;

function enabled() {
  const a = process.env.OCTA_ARMS_APPROVE_SECRET || '';
  return a.length >= 32 && a !== (process.env.OCTA_ARMS_SECRET || '');
}

function sweep() {
  const now = Date.now();
  for (const [id, e] of pending) {
    if (e.state === 'pending' && e.expires < now) e.state = 'expired';
    // forget finished entries an hour after they ended
    if (e.state !== 'pending' && e.state !== 'running' && (e.ended || e.expires) + 3600e3 < now) pending.delete(id);
  }
}

// Park an action. `run` is the only thing that can ever execute; the arguments are
// fixed now, so they cannot be swapped between proposal and approval.
function propose(tool, args, run) {
  if (!enabled()) {
    throw new Error('Approval gate is not configured. Set OCTA_ARMS_APPROVE_SECRET (32+ chars, different from OCTA_ARMS_SECRET). Gated tools stay off until then.');
  }
  sweep();
  if ([...pending.values()].filter(e => e.state === 'pending').length >= MAX_PENDING) {
    throw new Error('Too many pending actions. Ask the human to approve or deny some first.');
  }
  const id = crypto.randomBytes(4).toString('hex');
  const summary = (tool + ' ' + JSON.stringify(args)).slice(0, 600);
  pending.set(id, { tool, summary, run, state: 'pending', expires: Date.now() + ttlMs() });
  return 'NOT EXECUTED. Waiting for human approval (id ' + id + ', valid ' + Math.round(ttlMs() / 60000) +
    ' min). Tell the human to approve it on the approval channel. Do not retry. Check with approval_status.';
}

function status(id) {
  sweep();
  const e = pending.get(String(id));
  if (!e) return { state: 'unknown' };
  return { state: e.state, summary: e.summary, result: e.result };
}

function list() {
  sweep();
  return [...pending].filter(([, e]) => e.state === 'pending')
    .map(([id, e]) => ({ id, summary: e.summary, expires: new Date(e.expires).toISOString() }));
}

// Called only from the /approve endpoint.
async function decide(id, approve) {
  sweep();
  const e = pending.get(String(id));
  if (!e) return { ok: false, error: 'unknown id' };
  if (e.state !== 'pending') return { ok: false, error: 'already ' + e.state };
  if (!approve) { e.state = 'denied'; e.ended = Date.now(); return { ok: true, state: 'denied' }; }
  e.state = 'running'; // single use: a second approve sees "already running/done"
  try {
    const out = await e.run();
    e.result = Array.isArray(out) ? JSON.stringify(out) : String(out);
    e.state = 'done';
  } catch (err) {
    e.result = 'Error: ' + err.message;
    e.state = 'failed';
  }
  e.ended = Date.now();
  return { ok: true, state: e.state, result: e.result };
}

module.exports = { enabled, propose, status, list, decide };
