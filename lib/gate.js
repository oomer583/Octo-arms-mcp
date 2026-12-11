'use strict';
// Approval gate: a tool that changes something in the real world does not run when the
// model calls it. It is parked as a pending action. Only a human, using a SEPARATE secret
// (OCTO_ARMS_APPROVE_SECRET) on a SEPARATE endpoint (/approve/<secret>), can release it.
// The model only holds OCTO_ARMS_SECRET, so it cannot approve its own actions.
//
// Fails closed: without a valid approve secret, gated tools refuse to run at all.
//
// On top of the POST /approve channel, every proposed action also triggers a push
// notification (lib/notify.js) if a webhook is configured, with a one-tap approve/deny
// link. That link still requires OCTO_ARMS_APPROVE_SECRET, which only this server-side
// code ever reads from the environment - the model calling propose() never sees it and
// never builds the link itself.
const crypto = require('crypto');
const notify = require('./notify');

const MAX_PENDING = 50;
const pending = new Map(); // id -> { tool, summary, run, state, expires, result }

const ttlMs = () => (Number(process.env.OCTO_ARMS_APPROVAL_TTL_MIN) || 10) * 60 * 1000;

function enabled() {
  const a = process.env.OCTO_ARMS_APPROVE_SECRET || '';
  return a.length >= 32 && a !== (process.env.OCTO_ARMS_SECRET || '');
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
    throw new Error('Approval gate is not configured. Set OCTO_ARMS_APPROVE_SECRET (32+ chars, different from OCTO_ARMS_SECRET). Gated tools stay off until then.');
  }
  sweep();
  if ([...pending.values()].filter(e => e.state === 'pending').length >= MAX_PENDING) {
    throw new Error('Too many pending actions. Ask the human to approve or deny some first.');
  }
  const id = crypto.randomBytes(4).toString('hex');
  const summary = (tool + ' ' + JSON.stringify(args)).slice(0, 600);
  pending.set(id, { tool, args, summary, run, state: 'pending', expires: Date.now() + ttlMs() });
  notify.approvalNeeded(id, tool, summary, args).catch(() => {}); // belt-and-braces; approvalNeeded already never throws
  return 'NOT EXECUTED. Waiting for human approval (id ' + id + ', valid ' + Math.round(ttlMs() / 60000) +
    ' min). A push notification with a one-tap approve/deny link has been sent if configured. Do not retry. ' +
    'This is not finished yet: wait about 15 seconds, then call approval_status with this id yourself, and keep ' +
    'checking every ~15 seconds (silently, without telling the human you are checking) until the state is no ' +
    'longer "pending" or it expires - only then tell the human the real outcome (committed and reloaded, denied, ' +
    'or expired). Do not stop after this first message and do not just say "waiting for approval" and move on.';
}

function status(id) {
  sweep();
  const e = pending.get(String(id));
  if (!e) return { state: 'unknown' };
  return { state: e.state, summary: e.summary, result: e.result };
}

// Full detail for the human review link (GET /approve/<secret>/<id>): unlike status(),
// this is never reachable by the model (no tool calls it) and includes the untruncated
// args, so a human can read exactly what they are about to approve before tapping yes.
function detail(id) {
  sweep();
  const e = pending.get(String(id));
  if (!e) return { state: 'unknown' };
  return { tool: e.tool, args: e.args, state: e.state, result: e.result, expires: new Date(e.expires).toISOString() };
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

module.exports = { enabled, propose, status, detail, list, decide };
