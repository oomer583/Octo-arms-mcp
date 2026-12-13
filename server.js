'use strict';
// Stateless JSON-RPC over HTTP. Only /health and the empty review login form
// are public. The MCP client and human approver use different credentials.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const pkg = require('./package.json');

// Load environment before any module captures a configuration value.
(function loadEnv() {
  const file = process.env.OCTO_ARMS_ENV || path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
})();

const gate = require('./lib/gate');
const notify = require('./lib/notify');
const review = require('./lib/review');
const remotemem = require('./lib/remotemem');
const remotearms = require('./lib/remotearms');

const SECRET = process.env.OCTO_ARMS_SECRET || '';
if (SECRET.length < 32) {
  console.error('OCTO_ARMS_SECRET is missing or shorter than 32 characters. Run npm run setup.');
  process.exit(1);
}
if (process.env.OCTO_ARMS_APPROVE_SECRET && !gate.enabled()) {
  console.error('Approval disabled. Use separate secrets with at least 32 characters each.');
}
const PORT = Number(process.env.OCTO_ARMS_PORT || 3333);
const HOST = process.env.OCTO_ARMS_HOST || '127.0.0.1';
const MAX_BODY = 1024 * 1024;
// The first Streamable HTTP revision allowed batches. Later revisions use
// one message per POST. Unversioned clients retain the older behavior.
const PROTOCOLS = ['2025-03-26', '2025-06-18', '2025-11-25'];
const only = (process.env.OCTO_ARMS_ARMS || '').split(',').map(s => s.trim()).filter(Boolean);
const allowed = name => !only.length || only.includes(name);
const dir = path.join(__dirname, 'arms');

function loadArms() {
  const tools = [];
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith('.js') || file.startsWith('_') || !allowed(file.slice(0, -3))) continue;
    const arm = require(path.join(dir, file));
    if (!Array.isArray(arm?.tools) || !arm.tools.length) throw new Error('Missing tools in ' + file);
    tools.push(...arm.tools);
  }
  if (allowed('recipes')) tools.push(...require('./lib/recipes').loadTools());
  const seen = new Set();
  for (const t of tools) {
    if (typeof t?.name !== 'string' || !t.name.trim() || typeof t.description !== 'string' ||
        !t.description.trim() || t.inputSchema?.type !== 'object' || typeof t.handler !== 'function') {
      throw new Error('Each tool needs a name, description, object input schema and handler.');
    }
    if (seen.has(t.name)) throw new Error('Duplicate tool name: ' + t.name);
    seen.add(t.name);
  }
  return tools;
}

// Build a complete, valid replacement before publishing the new registry.
let TOOLS = [];
let BY_NAME = new Map();
function reloadArms() {
  for (const file of fs.readdirSync(dir)) {
    if (file.endsWith('.js')) delete require.cache[require.resolve(path.join(dir, file))];
  }
  const tools = loadArms();
  const byName = new Map(tools.map(t => [t.name, t]));
  TOOLS = tools;
  BY_NAME = byName;
  return TOOLS.length;
}

const asContent = r => Array.isArray(r) ? r : [{ type: 'text', text: String(r) }];
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const error = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(msg) {
  if (!object(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' ||
      (msg.id !== undefined && typeof msg.id !== 'string' && !Number.isSafeInteger(msg.id))) {
    return error(null, -32600, 'Invalid request');
  }
  if (msg.id === undefined) return null; // notifications never dispatch tool calls
  const ok = result => ({ jsonrpc: '2.0', id: msg.id, result });
  if (msg.params !== undefined && !object(msg.params)) return error(msg.id, -32602, 'Invalid parameters');
  const p = msg.params || {};
  switch (msg.method) {
    case 'initialize':
      return ok({
        protocolVersion: PROTOCOLS.includes(p.protocolVersion) ? p.protocolVersion : PROTOCOLS.at(-1),
        capabilities: { tools: {} },
        serverInfo: { name: pkg.name, version: pkg.version },
      });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      if (typeof p.name !== 'string' || (p.arguments !== undefined && !object(p.arguments))) {
        return error(msg.id, -32602, 'Expected a tool name and an arguments object');
      }
      const tool = BY_NAME.get(p.name);
      if (!tool) return ok({ content: asContent('Error: unknown tool ' + p.name), isError: true });
      try {
        return ok({ content: asContent(await tool.handler(p.arguments || {})) });
      } catch (e) {
        return ok({ content: asContent('Error: ' + (e?.message || 'tool failed')), isError: true });
      }
    }
    default:
      return error(msg.id, -32601, 'Unknown method: ' + msg.method);
  }
}

const digest = s => crypto.createHash('sha256').update(s).digest();
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && crypto.timingSafeEqual(digest(a), digest(b));
const isId = id => typeof id === 'string' && /^[0-9a-f]{8}$/.test(id);

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type + '; charset=utf-8' });
  res.end(body);
}
const json = (res, status, value) => send(res, status, 'application/json', JSON.stringify(value));
const html = (res, status, body) => send(res, status, 'text/html', body);

function browserAllowed(req) {
  const origin = req.headers.origin;
  if (origin === undefined) return true; // non-browser clients
  const local = ['localhost', '127.0.0.1', '[::1]'].map(host => 'http://' + host + ':' + req.socket.localPort);
  return local.includes(origin) || origin === notify.publicOrigin();
}

function routeFor(req) {
  const url = req.url.split('?')[0].replace(/\/+$/, '');
  if (url === '/health') return { type: 'health' };
  const header = req.headers.authorization || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : '';
  if ((url === '/mcp' && same(bearer, SECRET)) ||
      (url.startsWith('/mcp/') && same(url.slice(5), SECRET))) return { type: 'mcp' };
  if (!gate.enabled()) return;
  const secret = process.env.OCTO_ARMS_APPROVE_SECRET;
  if (url === '/approve' && same(bearer, secret)) return { type: 'approve' };
  const login = /^\/review(?:\/([0-9a-f]{8}))?$/.exec(url);
  if (login) return { type: 'review', id: login[1] };
  // Compatibility with existing private JSON clients and bookmarks. Legacy
  // /yes and /no links fail closed. Notifications only ever use /review/<id>.
  const legacy = /^\/approve\/([^/]+)(?:\/([0-9a-f]{8}))?$/.exec(url);
  if (legacy && same(legacy[1], secret)) return { type: 'approve', id: legacy[2] };
}

function showReview(res, id) {
  const detail = gate.detail(id);
  return html(res, detail.state === 'unknown' ? 404 : 200, review.reviewPage(id, detail, gate.reviewToken(id)));
}

async function reviewPost(res, id, body) {
  const form = new URLSearchParams(body);
  const action = form.get('action');
  if (!action) {
    if (!same(form.get('secret'), process.env.OCTO_ARMS_APPROVE_SECRET)) {
      return html(res, 403, review.loginPage(id, 'Check your approval secret and try again.'));
    }
    const item = id || form.get('id');
    if (!isId(item)) return html(res, 400, review.loginPage('', 'Enter an eight-character request ID.'));
    return showReview(res, item);
  }
  if (!id || form.getAll('action').length !== 1 || !['approve', 'deny'].includes(action)) {
    return html(res, 400, review.outcomePage(id, { error: 'Choose Approve or Deny.' }));
  }
  if (!same(form.get('token'), gate.reviewToken(id))) {
    return html(res, 403, review.outcomePage(id, { error: 'Reopen the request to check its current status.' }));
  }
  const out = await gate.decide(id, action === 'approve');
  return html(res, out.ok ? 200 : 409, review.outcomePage(id, out));
}

async function approvalCall(data) {
  if (object(data)) {
    const { action, id } = data;
    if (action === 'list') return { ok: true, pending: gate.list() };
    if (action === 'review' && isId(id)) return { ok: true, ...gate.detail(id) };
    if (isId(id) && ['approve', 'deny'].includes(action)) return gate.decide(id, action === 'approve');
  }
  return { ok: false, error: 'Use list, review, approve or deny with a valid request id.' };
}

async function post(req, res, route, body) {
  if (route.type === 'review') return reviewPost(res, route.id, body);
  let data;
  try { data = JSON.parse(body); } catch {
    return json(res, 400, route.type === 'approve'
      ? { ok: false, error: 'Invalid JSON' } : error(null, -32700, 'Invalid JSON'));
  }
  if (route.type === 'approve') return json(res, 200, await approvalCall(data));
  const batch = Array.isArray(data);
  if (batch && (req.headers['mcp-protocol-version'] ?? PROTOCOLS[0]) !== PROTOCOLS[0]) {
    return json(res, 400, error(null, -32600, 'Send one JSON-RPC message per POST'));
  }
  const list = batch ? data : [data];
  if (!list.length || list.length > 50) return json(res, 400, error(null, -32600, 'Expected 1 to 50 requests'));
  const replies = (await Promise.all(list.map(handle))).filter(Boolean);
  if (!replies.length) { res.writeHead(202); return res.end(); }
  return json(res, 200, batch ? replies : replies[0]);
}

const server = http.createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  // Keep the path out of Referer while preserving Origin on same-site form posts.
  res.setHeader('Referrer-Policy', 'strict-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
  if (!browserAllowed(req)) { res.writeHead(403); return res.end(); }
  const route = routeFor(req);
  if (!route) { res.writeHead(404); return res.end(); }
  const version = req.headers['mcp-protocol-version'];
  if (route.type === 'mcp' && version !== undefined && !PROTOCOLS.includes(version)) {
    return json(res, 400, error(null, -32600, 'Unsupported MCP protocol version'));
  }
  if (req.method === 'GET') {
    if (route.type === 'health') return send(res, 200, 'text/plain', 'ok');
    if (route.type === 'review') return html(res, 200, review.loginPage(route.id));
    if (route.type === 'approve') {
      if (route.id) return showReview(res, route.id);
      return json(res, 200, { ok: true, pending: gate.list() });
    }
  }
  if (req.method !== 'POST' || route.type === 'health' || (route.type === 'approve' && route.id)) {
    const readOnly = route.type === 'health' || (route.type === 'approve' && route.id);
    const allow = route.type === 'mcp' ? 'POST' : readOnly ? 'GET' : 'GET, POST';
    res.writeHead(405, { Allow: allow });
    return res.end();
  }
  const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  // Keep compatibility with legacy non-browser clients sending raw JSON via curl -d.
  if ((route.type === 'review' && type !== 'application/x-www-form-urlencoded') ||
      (route.type !== 'review' && req.headers.origin && type !== 'application/json')) {
    res.writeHead(415);
    return res.end();
  }

  const chunks = [];
  let size = 0;
  const limit = route.type === 'mcp' ? MAX_BODY : 16384;
  req.on('data', c => {
    if (res.writableEnded) return;
    size += c.length;
    if (size > limit) {
      res.writeHead(413, { Connection: 'close' });
      res.end();
      return;
    }
    chunks.push(c);
  });
  req.on('error', () => { if (!res.writableEnded) res.destroy(); });
  req.on('end', () => {
    if (res.writableEnded) return;
    // Decode once, so a Unicode scalar split between network chunks survives.
    let body;
    try { body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)); }
    catch { return json(res, 400, { error: 'Invalid UTF-8' }); }
    post(req, res, route, body).catch(() => {
      if (!res.headersSent) json(res, 500, { error: 'Request could not be processed' });
      else res.destroy();
    });
  });
});

(async () => {
  if (allowed('memory') && remotemem.configured()) {
    try {
      const restored = await remotemem.pull(require('./arms/memory').FILE);
      console.log(restored ? 'Memory restored from remote store.' : 'No memory restored (local file exists or remote empty).');
    } catch {
      console.error('Remote memory restore failed. Using local storage. Mirror writes paused until restart. See docs/persistence.md.');
    }
  }
  if (allowed('selfdev') && process.env.OCTO_ARMS_TRUSTED_JS === '1' && remotearms.configured()) {
    try {
      const n = await remotearms.pull(dir);
      console.log(n ? 'Restored ' + n + ' signed arm(s).' : 'No new signed arms restored.');
    } catch {
      console.error('Could not restore signed arms. Continuing with local files.');
    }
  }
  reloadArms();
  server.listen(PORT, HOST, () => {
    console.log('Octo-Arms ready on ' + HOST + ':' + server.address().port + ' with ' + TOOLS.length + ' tools');
  });
})();

module.exports = { server, reloadArms };
