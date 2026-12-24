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

const RETENTION_MS = 60 * 60 * 1000;
const iso = time => new Date(time).toISOString();

function approvalDeadline(now) {
  const minutes = Number(process.env.OCTO_ARMS_APPROVAL_TTL_MIN || 10);
  const deadline = new Date(now + minutes * 60 * 1000).getTime();
  if (!Number.isFinite(deadline) || deadline <= now) {
    throw new Error('OCTO_ARMS_APPROVAL_TTL_MIN must produce a valid future deadline.');
  }
  return deadline;
}

function enabled() {
  const a = process.env.OCTO_ARMS_APPROVE_SECRET || '';
  return a.length >= 32 && a !== (process.env.OCTO_ARMS_SECRET || '');
}

function sweep() {
  const now = Date.now();
  for (const [id, e] of pending) {
    if (e.state === 'pending' && now >= e.expires) {
      e.state = 'expired';
      e.ended = e.expires; // The deadline, not the time someone next polls.
      delete e.run;
    }
    // A running action can finish after its review deadline.
    if (e.ended !== undefined && now - e.ended >= RETENTION_MS) pending.delete(id);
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
  const created = Date.now();
  const expires = approvalDeadline(created);
  pending.set(id, { tool, args, summary, run, state: 'pending', created, expires });
  notify.approvalNeeded(id, tool, summary, args).catch(() => {}); // belt-and-braces; approvalNeeded already never throws
  return 'NOT EXECUTED. Waiting for human approval (id ' + id + ', review by ' + iso(expires) + '). ' +
    'Do not retry the action. Check approval_status with this id in about 15 seconds. ' +
    'Pending means waiting for a human; running means approved but still in progress. ' +
    'Only report completion when the state is done. Failed, denied, and expired are final. ' +
    'An unknown id has no available receipt and does not prove the action succeeded.';
}

function status(id) {
  sweep();
  const e = pending.get(String(id));
  if (!e) return { state: 'unknown' };
  return {
    state: e.state, summary: e.summary, result: e.result,
    createdAt: iso(e.created), expires: iso(e.expires),
    ...(e.started !== undefined && { startedAt: iso(e.started) }),
    ...(e.ended !== undefined && { endedAt: iso(e.ended) }),
  };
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
  if (!approve) {
    e.state = 'denied'; e.ended = Date.now();
    delete e.run;
    return { ok: true, state: 'denied' };
  }
  e.state = 'running'; // single use: a second approve sees "already running/done"
  e.started = Date.now();
  try {
    const out = await e.run();
    e.result = Array.isArray(out) ? JSON.stringify(out) : String(out);
    e.state = 'done';
  } catch (err) {
    e.result = 'Error: ' + (err instanceof Error ? err.message : 'Action failed');
    e.state = 'failed';
  }
  e.ended = Date.now();
  delete e.run;
  return { ok: true, state: e.state, result: e.result };
}

module.exports = { enabled, propose, status, detail, list, decide };
