'use strict';
// Generic "hand a job to something else" arm. Posts one JSON event to a target you have
// configured in .env - for example an n8n workflow that then messages Telegram, triggers
// another automation, or forwards to a second MCP-capable service. You can configure as
// many named targets as you want (one per automation); the model only ever picks a target
// BY NAME from the list you set up, it never supplies a URL itself. Every call still needs
// human approval, same as every other gated arm.
const gate = require('../lib/gate');

const MAX_PAYLOAD = 100 * 1024;
const NAME_RE = /^[a-z0-9_-]{1,40}$/i;

// Reads every configured webhook target from the environment:
//   OCTO_ARMS_WEBHOOK_URL / OCTO_ARMS_WEBHOOK_TOKEN           -> target "default"
//   OCTO_ARMS_WEBHOOK_URL_<NAME> / OCTO_ARMS_WEBHOOK_TOKEN_<NAME> -> target "<name>" (lowercased)
// Returns a Map: name -> { url, token }. Order is insertion order of process.env, "default" first.
function targets() {
  const out = new Map();
  if (/^https?:\/\//.test(process.env.OCTO_ARMS_WEBHOOK_URL || '')) {
    out.set('default', { url: process.env.OCTO_ARMS_WEBHOOK_URL, token: process.env.OCTO_ARMS_WEBHOOK_TOKEN || '' });
  }
  const re = /^OCTO_ARMS_WEBHOOK_URL_([A-Z0-9_]+)$/;
  for (const key of Object.keys(process.env)) {
    const m = key.match(re);
    if (!m) continue;
    const url = process.env[key];
    if (!/^https?:\/\//.test(url || '')) continue;
    const name = m[1].toLowerCase();
    out.set(name, { url, token: process.env['OCTO_ARMS_WEBHOOK_TOKEN_' + m[1]] || '' });
  }
  return out;
}

function pickTarget(requested) {
  const all = targets();
  if (all.size === 0) {
    throw new Error('No webhook target is configured. Set OCTO_ARMS_WEBHOOK_URL (or OCTO_ARMS_WEBHOOK_URL_<NAME> for a named one) in .env.');
  }
  if (requested === undefined || requested === null || requested === '') {
    if (all.size === 1) return { name: [...all.keys()][0], ...[...all.values()][0] };
    throw new Error('More than one webhook target is configured - say which with "target". Configured: ' + [...all.keys()].join(', '));
  }
  if (!NAME_RE.test(String(requested))) throw new Error('Invalid target name.');
  const name = String(requested).toLowerCase();
  const t = all.get(name);
  if (!t) throw new Error('No webhook target named "' + requested + '". Configured: ' + ([...all.keys()].join(', ') || '(none)'));
  return { name, ...t };
}

async function send(target, event, payload, id) {
  const headers = { 'Content-Type': 'application/json' };
  if (target.token) headers.Authorization = 'Bearer ' + target.token;
  const r = await fetch(target.url, {
    method: 'POST', headers, redirect: 'error',
    body: JSON.stringify({ event, payload, approval_id: id }),
    signal: AbortSignal.timeout(15000),
  });
  const body = (await r.text()).slice(0, 500);
  return 'HTTP ' + r.status + (body ? '\n' + body : '');
}

const tools = [
  {
    name: 'webhook_send',
    description:
      'Send an event to a configured webhook target (for example "make_video" with a script). ' +
      'If more than one target is configured, "target" is required - call webhook_targets first if unsure. ' +
      'It does NOT run immediately: a human must approve it first on a separate channel. ' +
      'After calling, tell the human the approval id and wait; never call it again to "retry".',
    inputSchema: {
      type: 'object',
      properties: {
        event: { type: 'string', description: 'Short event name, letters, digits, _ and - only.' },
        payload: { type: 'object', description: 'JSON data for the receiver.' },
        target: { type: 'string', description: 'Which configured webhook target to use, by name (see webhook_targets). Optional only when exactly one target is configured.' },
      },
      required: ['event'],
    },
    handler: async ({ event, payload = {}, target }) => {
      if (!/^[\w-]{1,40}$/.test(String(event))) throw new Error('Invalid event name.');
      if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) throw new Error('payload must be an object.');
      if (JSON.stringify(payload).length > MAX_PAYLOAD) throw new Error('payload too large (100 KB max).');
      const t = pickTarget(target); // throws (before any approval is created) if unset/ambiguous/unknown
      const description = 'Send "' + event + '" to webhook target "' + t.name + '". Payload: ' + JSON.stringify(payload).slice(0, 300);
      const id = { v: '' };
      const msg = gate.propose('webhook_send', { event, payload, target: t.name, description }, () => send(t, event, payload, id.v));
      id.v = (msg.match(/id ([0-9a-f]{8})/) || [])[1] || '';
      return msg;
    },
  },
  {
    name: 'webhook_targets',
    description: 'List the webhook targets configured in .env (names only, no URLs or tokens). Read-only. Check this before calling webhook_send if you are not sure what is configured.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => {
      const all = targets();
      if (all.size === 0) return 'No webhook target is configured.';
      return [...all.keys()].map((n) => '- ' + n).join('\n');
    },
  },
];

module.exports = { tools, targets, pickTarget };
