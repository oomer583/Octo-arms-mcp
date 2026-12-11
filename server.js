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

async function handle(msg) {
  if (!msg || msg.id === undefined) return null; // notifications get no reply
  const ok = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize':
      return ok({
        protocolVersion: (msg.params && msg.params.protocolVersion) || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'octo-arms', version: '0.3.0' },
      });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      const p = msg.params || {};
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

function authorized(req) {
  const url = req.url.split('?')[0].replace(/\/+$/, '');
  if (url.startsWith('/mcp/') && same(url.slice(5), SECRET)) return true; // secret in the path
  if (url === '/mcp') {                                                    // or a Bearer header
    const h = req.headers.authorization || '';
    return h.startsWith('Bearer ') && same(h.slice(7), SECRET);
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

const server = http.createServer((req, res) => {
  // Unauthenticated on purpose: a liveness probe (e.g. a Cloudflare Container's
  // readiness check) needs to reach this before it has any secret. Leaks nothing.
  if (req.method === 'GET' && req.url.split('?')[0].replace(/\/+$/, '') === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }
  const approvalParts_ = approvalParts(req);
  const isApproval = approvalParts_ !== null;
  if (!isApproval && !authorized(req)) { res.writeHead(404); return res.end(); }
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
      const replies = (await Promise.all(list.map(handle))).filter(Boolean);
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
