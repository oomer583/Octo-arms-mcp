'use strict';
// Octo-Arms: one brain, many arms. A zero-dependency MCP server (JSON-RPC over HTTP).
// Each "arm" is a file in ./arms that exports { tools: [...] }.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const gate = require('./lib/gate');
const notify = require('./lib/notify');
const remotemem = require('./lib/remotemem');
const remotearms = require('./lib/remotearms');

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

async function handle(msg, mode, req) {
  if (!msg || msg.id === undefined) return null; // notifications get no reply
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
  if (!rest.length || !same(rest[0], process.env.OCTO_ARMS_APPROVE_SECRET)) return null;
  return rest.slice(1); // [] or [id] or [id, decision]
}

async function approvalCall(body) {
  const { action, id } = JSON.parse(body);
  if (action === 'list') return { ok: true, pending: gate.list() };
  if (action === 'approve' || action === 'deny') return gate.decide(id, action === 'approve');
  return { ok: false, error: 'action must be list, approve or deny' };
}

// GET side of the same channel: a human tapping a push-notification link, not a script.
async function approvalGet(res, parts) {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  if (parts.length === 0) {
    const items = gate.list();
    return res.end(items.length
      ? items.map((i) => i.id + '  ' + i.summary + '  (expires ' + i.expires + ')').join('\n\n')
      : 'No pending approvals.');
  }
  const [id, decision] = parts;
  if (parts.length === 1) {
    const d = gate.detail(id);
    if (d.state === 'unknown') return res.end('Unknown id.');
    const note = notify.buildNote(d.tool, d.args);
    return res.end(note + '\n\nState: ' + d.state + '\nExpires: ' + d.expires + '\n\nRaw: ' + JSON.stringify(d.args));
  }
  if (decision !== 'yes' && decision !== 'no') { res.writeHead(400); return res.end('decision must be yes or no'); }
  const out = await gate.decide(id, decision === 'yes');
  if (!out.ok) return res.end('Error: ' + out.error);
  return res.end((decision === 'yes' ? 'Approved' : 'Denied') + ' (' + out.state + ').' + (out.result ? '\n' + out.result : ''));
}

// ---------- public, unauthenticated demo ----------
// Why this exists: some submission processes (hackathon judging, for one) explicitly
// forbid a "try it out" link that needs a secret or special permission to open - but a
// judge still has to be able to see this thing actually work, not just watch a video.
// This gives them exactly one real capability, with no secret at all: proposing a new
// arm. It runs through the IDENTICAL pipeline a connected AI would trigger (stage,
// static scan, sandbox, approval gate) - nothing submitted here ever actually executes
// on the real server, it only ever gets as far as "waiting for human approval", same as
// every other feature_propose call. The two other main-secret tools (memory_*, host
// status, etc.) are deliberately NOT reachable from here.
const DEMO_HTML = fs.readFileSync(path.join(__dirname, 'public', 'demo.html'), 'utf8');
const demoHits = new Map(); // ip -> timestamps (ms), so a public page can't spam the real approval webhook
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

async function demoRoute(req, res, urlPath) {
  if (urlPath === '/demo' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(DEMO_HTML);
  }
  if (urlPath === '/demo/tools' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ tools: TOOLS.map(({ name, description }) => ({ name, description })) }));
  }
  if (urlPath === '/demo/propose' && req.method === 'POST') {
    if (demoRateLimited(req)) {
      res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'Too many demo proposals from this address recently - try again in a few minutes.' }));
    }
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > MAX_BODY) break; }
    let args;
    try { args = JSON.parse(body); } catch { args = null; }
    const tool = BY_NAME.get('feature_propose');
    if (!args || !tool) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'feature_propose is unavailable right now, or the request body was not valid JSON.' }));
    }
    try {
      const result = await tool.handler({
        name: String(args.name || ''),
        description: String(args.description || ''),
        code: String(args.code || ''),
        usage_note: String(args.usage_note || ''),
      });
      const m = /id ([a-f0-9]+)/.exec(String(result));
      const detail = m ? gate.detail(m[1]) : null;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({
        result,
        static_scan: detail && detail.args ? detail.args.touches : undefined,
        sandbox: detail && detail.args ? detail.args.sandbox : undefined,
      }));
    } catch (e) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ result: 'Error: ' + e.message }));
    }
  }
  res.writeHead(404);
  return res.end();
}

const server = http.createServer((req, res) => {
  // Unauthenticated on purpose: a liveness probe (e.g. a Cloudflare Container's
  // readiness check) needs to reach this before it has any secret. Leaks nothing.
  if (req.method === 'GET' && req.url.split('?')[0].replace(/\/+$/, '') === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }
  const urlPath = req.url.split('?')[0].replace(/\/+$/, '') || '/';
  if (urlPath === '/demo' || urlPath.startsWith('/demo/')) return demoRoute(req, res, urlPath);
  const approvalParts_ = approvalParts(req);
  const isApproval = approvalParts_ !== null;
  const mode = authorized(req); // 'full' | 'demo' | false
  if (!isApproval && !mode) { res.writeHead(404); return res.end(); }
  if (isApproval && req.method === 'GET') return approvalGet(res, approvalParts_);
  if (req.method !== 'POST') { res.writeHead(405, { Allow: isApproval ? 'GET, POST' : 'POST' }); return res.end(); }
  let body = '';
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > MAX_BODY) { res.writeHead(413); res.end(); req.destroy(); return; }
    body += c;
  });
  req.on('end', async () => {
    if (res.writableEnded) return;
    if (isApproval) {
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
  reloadArms(); // first real load of TOOLS/BY_NAME, now that any self-added arms are back on disk
  server.listen(PORT, HOST, () => {
    console.log('Octo-Arms ready on ' + HOST + ':' + PORT + ' with ' + TOOLS.length + ' tools');
  });
})();

module.exports = { server, reloadArms };
