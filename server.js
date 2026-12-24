'use strict';
// Octo-Arms: one brain, many arms. A zero-dependency MCP server (JSON-RPC over HTTP).
// Each "arm" is a file in ./arms that exports { tools: [...] }.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const gate = require('./lib/gate');
const notify = require('./lib/notify');
const approvalHttp = require('./lib/approval-http');
const { renderApprovalReview } = require('./lib/approval-view');
const remotemem = require('./lib/remotemem');
const remotearms = require('./lib/remotearms');
const remoterecipes = require('./lib/remoterecipes');

// Optional .env file next to this script (KEY=value lines). Real environment variables win.
(function loadEnv() {
  const file = process.env.OCTO_ARMS_ENV || path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
})();

const SECRET = process.env.OCTO_ARMS_SECRET || '';
if (SECRET.length < 32) {
  console.error('OCTO_ARMS_SECRET is missing or shorter than 32 characters.');
  console.error('Generate one with: node -e "console.log(require(\'crypto\').randomBytes(24).toString(\'hex\'))"');
  process.exit(1);
}
const PORT = Number(process.env.OCTO_ARMS_PORT) || 3333;
const HOST = process.env.OCTO_ARMS_HOST || '127.0.0.1';
const MAX_BODY = 1024 * 1024; // 1 MB
const MAX_BATCH = 32; // Bound dispatch work independently of payload bytes.
const APPROVAL_LINK_MODE = process.env.OCTO_ARMS_APPROVAL_LINK_MODE || 'legacy';
if (!['legacy', 'confirm'].includes(APPROVAL_LINK_MODE)) {
  console.error('OCTO_ARMS_APPROVAL_LINK_MODE must be legacy or confirm.');
  process.exit(1);
}

// ---------- load arms ----------
function loadArms() {
  const dir = path.join(__dirname, 'arms');
  const only = (process.env.OCTO_ARMS_ARMS || '').split(',').map(s => s.trim()).filter(Boolean);
  const tools = [];
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith('.js') || file.startsWith('_')) continue;
    const name = file.slice(0, -3);
    if (only.length && !only.includes(name)) continue;
    const arm = require(path.join(dir, file));
    for (const t of arm.tools || []) tools.push(t);
  }
  // Recipes approved through recipe_propose live as small JSON files (bounded lists of
  // fixed text operations, never code) and load here as arm_<name> tools.
  if (!only.length || only.includes('recipes')) tools.push(...require('./lib/recipes').loadTools());
  const seen = new Set();
  for (const t of tools) {
    if (seen.has(t.name)) throw new Error('Duplicate tool name: ' + t.name);
    seen.add(t.name);
  }
  return tools;
}
// Populated for real just before server.listen(), once any self-added arms have been
// restored from the remote store (see bootstrapArms() below) - loadArms() only sees
// what's on disk, so restoring has to happen first. Placeholder here only so `handle()`
// below has something to close over; nothing reads TOOLS/BY_NAME before listen() runs.
let TOOLS = [];
let BY_NAME = new Map();
// require() caches by resolved path, so this does not reload or re-run the
// arm a second time; it just gets at the memory file path it already uses.
const MEMORY_FILE = require('./arms/memory').FILE;

// Called after feature_propose's approved code lands in arms/ (see arms/selfdev.js), so a
// newly approved arm can be used right away instead of needing `node server.js` restarted.
// Busts the require cache for every arm file (not just the new one - cheap, and correct if
// an arm was hand-edited on disk too) and re-derives TOOLS/BY_NAME the same way startup
// does. Throws (and changes nothing) if the result would be invalid, e.g. a duplicate tool
// name - the server keeps running on the last good set either way.
function reloadArms() {
  const dir = path.join(__dirname, 'arms');
  for (const file of fs.readdirSync(dir)) {
    if (file.endsWith('.js')) delete require.cache[require.resolve(path.join(dir, file))];
  }
  const tools = loadArms(); // throws on a duplicate name; nothing below runs if it does
  TOOLS = tools;
  BY_NAME = new Map(TOOLS.map(t => [t.name, t]));
  return TOOLS.length;
}

const asContent = (r) => (Array.isArray(r) ? r : [{ type: 'text', text: String(r) }]);

// A connection made through the fixed, public /mcp/demo path (see authorized() below) only
// ever sees this subset - the same single real capability the unauthenticated /demo web page
// already offers, just over the real MCP protocol instead of a bespoke form, for anyone who
// wants to point an actual MCP client (Claude, or any other) at it instead of a browser. Not
// a secret - there is nothing to protect here beyond what /demo already exposes to anyone.
const DEMO_MCP_ALLOWED = new Set(['feature_propose', 'feature_list', 'approval_status']);

const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

async function handle(msg, mode, req) {
  // Validate the envelope before deciding a request is a notification. Only a valid
  // notification may be silent; malformed requests must never dispatch an arm.
  if (!record(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' ||
      !msg.method || (msg.id !== undefined && msg.id !== null &&
      typeof msg.id !== 'string' && !(typeof msg.id === 'number' && Number.isFinite(msg.id)))) {
    return rpcError(null, -32600, 'Invalid Request');
  }
  if (msg.id === undefined) return null; // valid notifications get no reply
  if (msg.params !== undefined && !record(msg.params)) {
    return rpcError(msg.id, -32602, 'Invalid params: expected an object');
  }
  const ok = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  const demo = mode === 'demo';
  const tools = demo ? TOOLS.filter((t) => DEMO_MCP_ALLOWED.has(t.name)) : TOOLS;
  switch (msg.method) {
    case 'initialize':
      return ok({
        protocolVersion: (msg.params && msg.params.protocolVersion) || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'octo-arms' + (demo ? '-demo' : ''), version: '0.3.0' },
      });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      const p = msg.params || {};
      if (typeof p.name !== 'string' || !p.name || (p.arguments !== undefined && !record(p.arguments))) {
        return rpcError(msg.id, -32602, 'Invalid tool name or arguments');
      }
      if (demo && !DEMO_MCP_ALLOWED.has(p.name)) {
        return ok({ content: asContent('Error: ' + p.name + ' is not available over the public demo connection - only ' + [...DEMO_MCP_ALLOWED].join(', ') + ' are. See README for your own OCTO_ARMS_SECRET.'), isError: true });
      }
      if (demo && p.name === 'feature_propose' && demoRateLimited(req)) {
        return ok({ content: asContent('Too many demo proposals from this address recently - try again in a few minutes.'), isError: true });
      }
      const tool = BY_NAME.get(p.name);
      if (!tool) return ok({ content: asContent('Error: unknown tool ' + p.name), isError: true });
      try {
        return ok({ content: asContent(await tool.handler(p.arguments || {})) });
      } catch (e) {
        return ok({ content: asContent('Error: ' + e.message), isError: true });
      }
    }
    default:
      return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Unknown method: ' + msg.method } };
  }
}

// ---------- auth ----------
const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

// Returns 'full' (real OCTO_ARMS_SECRET, every tool), 'demo' (fixed public path, the
// DEMO_MCP_ALLOWED subset only, rate-limited), or false (not authorized at all, 404).
function authorized(req) {
  const url = req.url.split('?')[0].replace(/\/+$/, '');
  if (url === '/mcp/demo') return 'demo';
  if (url.startsWith('/mcp/') && same(url.slice(5), SECRET)) return 'full'; // secret in the path
  if (url === '/mcp') {                                                    // or a Bearer header
    const h = req.headers.authorization || '';
    return h.startsWith('Bearer ') && same(h.slice(7), SECRET) ? 'full' : false;
  }
  return false;
}

// The human-only approval channel. Different secret from the model's, never listed as a tool.
// Path shape after the secret is optional: "", "/<id>" (review), "/<id>/yes" or "/<id>/no"
// (one-tap decide, for a push-notification link - see lib/notify.js). All of it needs the
// same OCTO_ARMS_APPROVE_SECRET; the model never holds that secret, so it can't build or
// guess these links itself.
function approvalParts(req) {
  const url = req.url.split('?')[0].replace(/\/+$/, '');
  if (!gate.enabled() || !url.startsWith('/approve/')) return null;
  const rest = url.slice('/approve/'.length).split('/').filter(Boolean); // [secret, id?, decision?]
  if (!rest.length) return null;
  const secret = process.env.OCTO_ARMS_APPROVE_SECRET;
  // Preserve old raw links, while allowing the review form to safely encode
  // its authenticated path segment as a URL component.
  if (!same(rest[0], secret)) {
    try { if (!same(decodeURIComponent(rest[0]), secret)) return null; }
    catch { return null; }
  }
  return rest.slice(1); // [] or [id] or [id, decision]
}

async function approvalCall(body) {
  const { action, id } = JSON.parse(body);
  if (action === 'list') return { ok: true, pending: gate.list() };
  if (action === 'approve' || action === 'deny') return gate.decide(id, action === 'approve');
  return { ok: false, error: 'action must be list, approve or deny' };
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// A tiny, self-contained confirmation page - no external assets. This exists because a
// plain-text response, opened from a Discord/Telegram in-app browser on a phone, can look
// enough like "nothing happened" that a human taps away before reading it. A big colored
// heading they cannot miss fixes that.
function decisionPage(ok, out, decision) {
  const approved = decision === 'yes';
  const title = !ok ? 'Error' : approved ? 'Approved' : 'Denied';
  const color = !ok ? '#b00020' : approved ? '#1a7f37' : '#b00020';
  const body = !ok ? out.error : (out.result || ('State: ' + out.state));
  return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + escapeHtml(title) + ' - Octo-Arms</title></head>' +
    '<body style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#1a1a1a">' +
    '<h1 style="color:' + color + ';font-size:28px;margin-bottom:4px">' + (ok ? (approved ? '✅ ' : '❌ ') : '⚠️ ') + escapeHtml(title) + '</h1>' +
    '<pre style="white-space:pre-wrap;font-family:inherit;font-size:15px;line-height:1.5;background:#f6f6f6;padding:12px 16px;border-radius:8px">' +
    escapeHtml(body) + '</pre>' +
    '<p style="color:#666;font-size:13px">You can close this page.</p></body></html>';
}

// Only authenticated human review pages get the form token and full details.
function approvalReview(res, id, { decisionHint, error, status = 200 } = {}) {
  const detail = gate.detail(id);
  const receipt = { ...gate.status(id), id, tool: detail.tool };
  const known = receipt.state !== 'unknown';
  const html = renderApprovalReview({
    receipt,
    note: known ? notify.buildNote(detail.tool, detail.args) : '',
    args: known ? detail.args : undefined,
    formAction: '/approve/' + encodeURIComponent(process.env.OCTO_ARMS_APPROVE_SECRET) + '/' + encodeURIComponent(id),
    nonce: approvalHttp.confirmationToken(id, receipt, process.env.OCTO_ARMS_APPROVE_SECRET),
    decisionHint,
    error,
  });
  res.writeHead(status === 200 && !known ? 404 : status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  });
  return res.end(html);
}

async function approvalForm(req, res, parts, body) {
  const [id] = parts;
  if (parts.length !== 1) { res.writeHead(404); return res.end(); }
  if (!approvalHttp.sameOriginReview(req, process.env.OCTO_ARMS_PUBLIC_URL, true)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Review must be submitted from the approval page.');
  }
  const receipt = gate.status(id);
  if (receipt.state !== 'pending') {
    return approvalReview(res, id, { error: 'This action is no longer waiting for review.', status: 409 });
  }
  const form = approvalHttp.parseConfirmation(body);
  if (!form || !approvalHttp.validConfirmationToken(form.nonce, id, receipt, process.env.OCTO_ARMS_APPROVE_SECRET)) {
    return approvalReview(res, id, { error: 'Review confirmation was invalid. Read the details and submit again.', status: 400 });
  }
  const out = await gate.decide(id, form.decision === 'yes');
  return approvalReview(res, id, { error: out.ok ? undefined : out.error, status: out.ok ? 200 : 409 });
}

// In confirm mode visiting a notification link only opens review. The legacy
// one-tap behavior remains opt-in/default for existing users.
async function approvalGet(req, res, parts) {
  if (parts.length === 0) {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    const items = gate.list();
    return res.end(items.length
      ? items.map((i) => i.id + '  ' + i.summary + '  (expires ' + i.expires + ')').join('\n\n')
      : 'No pending approvals.');
  }
  const [id, decision] = parts;
  if (parts.length === 1) {
    if (approvalHttp.wantsHtml(req)) return approvalReview(res, id);
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    const d = gate.detail(id);
    if (d.state === 'unknown') return res.end('Unknown id.');
    const note = notify.buildNote(d.tool, d.args);
    return res.end(note + '\n\nState: ' + d.state + '\nExpires: ' + d.expires + '\n\nRaw: ' + JSON.stringify(d.args));
  }
  if (parts.length !== 2 || (decision !== 'yes' && decision !== 'no')) {
    res.writeHead(400); return res.end('decision must be yes or no');
  }
  if (APPROVAL_LINK_MODE === 'confirm') return approvalReview(res, id, { decisionHint: decision });
  const out = await gate.decide(id, decision === 'yes');
  res.writeHead(out.ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
  return res.end(decisionPage(out.ok, out, decision));
}

// ---------- public, unauthenticated demo ----------
// Why this exists: some submission processes (hackathon judging, for one) explicitly
// forbid a "try it out" link that needs a secret or special permission to open - but a
// judge still has to be able to see this thing actually work, not just watch a video.
// This gives them one real capability (plus two read-only lookups), with no secret at all: proposing a new
// arm. It runs through the IDENTICAL pipeline a connected AI would trigger (stage,
// static scan, sandbox, approval gate) - nothing submitted here ever actually executes
// on the real server, it only ever gets as far as "waiting for human approval", same as
// every other feature_propose call. The two other main-secret tools (memory_*, host
// status, etc.) are deliberately NOT reachable from here.
const DEMO_EXPLAINER = [
  'Octo-Arms - public demo MCP connection',
  '',
  'This URL is a real MCP server endpoint - no secret, nothing special to access it. Paste',
  'it into an MCP client (Claude, or any other) as a custom connector:',
  '',
  '  ' + (process.env.OCTO_ARMS_PUBLIC_URL ? process.env.OCTO_ARMS_PUBLIC_URL.replace(/\/+$/, '') + '/mcp/demo' : '<this URL>'),
  '',
  'It exposes three tools: feature_propose (the only one that does real work), and',
  'feature_list and approval_status (both read-only). feature_propose is scoped the same way',
  'everywhere else in this project - every proposal runs through a static code scan, an',
  'isolated sandbox execution, and a human approval gate before it could ever run. Nothing',
  'submitted here ever actually executes; it only ever reaches "waiting for approval".',
  '',
  'Full project: https://github.com/oomer583/Octo-arms-mcp',
].join('\n') + '\n';

const demoHits = new Map(); // ip -> timestamps (ms), so a public endpoint can't spam the real approval webhook
function demoRateLimited(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
  const windowMs = 15 * 60 * 1000;
  const max = Number(process.env.OCTO_ARMS_DEMO_RATE_LIMIT) || 5;
  const now = Date.now();
  const hits = (demoHits.get(ip) || []).filter((t) => now - t < windowMs);
  if (hits.length >= max) { demoHits.set(ip, hits); return true; }
  hits.push(now);
  demoHits.set(ip, hits);
  return false;
}

const server = http.createServer((req, res) => {
  // Responses can contain private memories, approval details, or URL credentials.
  // Keep them out of caches and prevent a browser from forwarding the URL as a referrer.
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  // Unauthenticated on purpose: a host's own liveness/readiness probe needs to reach this
  // before it has any secret. Leaks nothing.
  if (req.method === 'GET' && req.url.split('?')[0].replace(/\/+$/, '') === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }
  const approvalParts_ = approvalParts(req);
  const isApproval = approvalParts_ !== null;
  const mode = authorized(req); // 'full' | 'demo' | false
  if (!isApproval && !mode) { res.writeHead(404); return res.end(); }
  if (isApproval && req.method === 'GET') return approvalGet(req, res, approvalParts_);
  // /mcp/demo answers a plain GET too (a browser visiting the same URL a judge pasted into
  // an MCP client), instead of only a 405 - one single URL works either way.
  if (mode === 'demo' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(DEMO_EXPLAINER);
  }
  if (req.method !== 'POST') { res.writeHead(405, { Allow: isApproval ? 'GET, POST' : (mode === 'demo' ? 'GET, POST' : 'POST') }); return res.end(); }
  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > MAX_BODY) { res.writeHead(413); res.end(); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', async () => {
    if (res.writableEnded) return;
    // Do not decode each Buffer separately: a multi-byte character may straddle
    // TCP chunks. Reject bad UTF-8 instead of storing altered user text.
    let body;
    try { body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)); }
    catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(isApproval ? { ok: false, error: 'Invalid UTF-8' } : rpcError(null, -32700, 'Invalid UTF-8')));
    }
    if (isApproval) {
      if (approvalParts_.length) {
        const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (contentType !== 'application/x-www-form-urlencoded') {
          res.writeHead(415, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Use the confirmation form or the base JSON approval endpoint.');
        }
        try { return await approvalForm(req, res, approvalParts_, body); }
        catch {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Could not render approval receipt. Check approval_status before retrying.');
        }
      }
      if (!approvalHttp.sameOriginReview(req, process.env.OCTO_ARMS_PUBLIC_URL)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Approval requests must be same-origin.');
      }
      try {
        const out = await approvalCall(body);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(out));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
      }
    }
    try {
      const incoming = JSON.parse(body);
      const list = Array.isArray(incoming) ? incoming : [incoming];
      if (!list.length || list.length > MAX_BATCH) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(rpcError(null, -32600, !list.length ? 'Empty batch' : 'Batch exceeds ' + MAX_BATCH + ' requests')));
      }
      const replies = (await Promise.all(list.map((m) => handle(m, mode, req)))).filter(Boolean);
      if (!replies.length) { res.writeHead(202); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(Array.isArray(incoming) ? replies : replies[0]));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } }));
    }
  });
});

(async () => {
  if (remotemem.configured()) {
    try {
      const restored = await remotemem.pull(MEMORY_FILE);
      console.log(restored ? 'Memory restored from remote store.' : 'Remote store configured but empty; starting fresh.');
    } catch (e) {
      console.error('Could not restore memory from remote store, starting from local file if present: ' + e.message);
    }
  }
  if (remotearms.configured()) {
    try {
      const n = await remotearms.pull(path.join(__dirname, 'arms'));
      console.log(n ? 'Restored ' + n + ' self-added arm(s) from remote store.' : 'Remote arms store configured but empty; nothing to restore.');
    } catch (e) {
      console.error('Could not restore self-added arms from remote store, continuing with what is on disk: ' + e.message);
    }
  }
  if (remoterecipes.configured()) {
    try {
      const n = await remoterecipes.pull(require('./lib/recipes').directory());
      console.log(n ? 'Restored ' + n + ' recipe(s) from remote store.' : 'Remote recipes store configured but empty; nothing to restore.');
    } catch (e) {
      console.error('Could not restore recipes from remote store, continuing with what is on disk: ' + e.message);
    }
  }
  reloadArms(); // first real load of TOOLS/BY_NAME, now that any self-added arms are back on disk
  server.listen(PORT, HOST, () => {
    console.log('Octo-Arms ready on ' + HOST + ':' + PORT + ' with ' + TOOLS.length + ' tools');
  });
})();

module.exports = { server, reloadArms };
