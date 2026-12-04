'use strict';
// Generic "hand a job to something else" arm. It sends one JSON POST to the URL you set in
// OCTO_ARMS_WEBHOOK_URL (for example an n8n webhook or your own video agent).
// The URL comes from configuration, never from the model. Every call needs human approval.
const gate = require('../lib/gate');

const MAX_PAYLOAD = 100 * 1024;

async function send(event, payload, id) {
  const url = process.env.OCTO_ARMS_WEBHOOK_URL;
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.OCTO_ARMS_WEBHOOK_TOKEN) headers.Authorization = 'Bearer ' + process.env.OCTO_ARMS_WEBHOOK_TOKEN;
  const r = await fetch(url, {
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
    description: 'Send an event to the configured webhook (for example "make_video" with a script). It does NOT run immediately: a human must approve it first on a separate channel. After calling, tell the human the approval id and wait; never call it again to "retry".',
    inputSchema: {
      type: 'object',
      properties: {
        event: { type: 'string', description: 'Short event name, letters, digits, _ and - only.' },
        payload: { type: 'object', description: 'JSON data for the receiver.' },
      },
      required: ['event'],
    },
    handler: async ({ event, payload = {} }) => {
      const url = process.env.OCTO_ARMS_WEBHOOK_URL || '';
      if (!/^https?:\/\//.test(url)) throw new Error('OCTO_ARMS_WEBHOOK_URL is not set to an http(s) address.');
      if (!/^[\w-]{1,40}$/.test(String(event))) throw new Error('Invalid event name.');
      if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) throw new Error('payload must be an object.');
      if (JSON.stringify(payload).length > MAX_PAYLOAD) throw new Error('payload too large (100 KB max).');
      const id = { v: '' };
      const msg = gate.propose('webhook_send', { event, payload }, () => send(event, payload, id.v));
      id.v = (msg.match(/id ([0-9a-f]{8})/) || [])[1] || '';
      return msg;
    },
  },
];

module.exports = { tools };
