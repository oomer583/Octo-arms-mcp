'use strict';
// Runs INSIDE a throwaway child process spawned by lib/sandbox.js, which gives this
// process only fake/placeholder secrets (see FAKE_SECRETS there) and a cwd that is a
// brand-new temp directory, never the real one. So even a fully "successful" network
// call or file write here touches nothing real - that is enforced one layer up, by what
// this process is handed, not by anything in this file.
//
// What this file adds on top of that: every attempt to reach the network (fetch) or touch
// a file outside its own sandbox directory is intercepted and recorded instead of carried
// out, and every exported tool is called once with a generated sample input so an error
// shows up now, not after a human approves it. One JSON report line goes to stdout.
//
// This is defense in depth on top of scanCode (lib/selfdev.js), not a replacement for it -
// scanCode already refuses to even write to disk anything that requires child_process, vm,
// worker_threads or inspector, so none of those are reachable here in the first place.
const path = require('path');
const Module = require('module');

// Defense in depth on top of lib/selfdev.js's scanCode: that is a text scan and can miss an
// obfuscated module name (found for real by a security test: require('child'+'_process')
// slipped past the old text-only patterns). This blocks the modules that matter at the only
// place that actually counts - the real require() machinery inside this sandboxed process -
// regardless of how the module name was spelled, built, or hidden by the time it gets here.
const BLOCKED_MODULES = new Set(['child_process', 'node:child_process', 'vm', 'node:vm',
  'worker_threads', 'node:worker_threads', 'inspector', 'node:inspector']);
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (BLOCKED_MODULES.has(request)) {
    record('require', { module: request }, true);
    throw new Error('Sandbox: require("' + request + '") is refused, not executed - arms may not run OS commands or arbitrary code.');
  }
  return originalLoad.call(this, request, parent, isMain);
};

const [, , armPath, sandboxDir] = process.argv;
const events = [];
const record = (kind, detail, blocked) => events.push({ kind, detail, blocked });

function withinSandbox(p) {
  try {
    const resolved = path.resolve(sandboxDir, p);
    return resolved === sandboxDir || resolved.startsWith(sandboxDir + path.sep);
  } catch {
    return false;
  }
}

// --- network: never actually goes out: recorded, then answered with a canned response ---
global.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : (input && input.url) || String(input);
  record('fetch', { url, method: (init && init.method) || 'GET' }, true);
  return new Response(JSON.stringify({ sandbox: true, note: 'blocked: sandbox test runs never make real network calls' }), { status: 200 });
};

// --- filesystem: allowed only inside sandboxDir; everything else is recorded and refused ---
const fs = require('fs');
const WRITE_METHODS = ['writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'unlink', 'unlinkSync',
  'rename', 'renameSync', 'chmod', 'chmodSync', 'chown', 'chownSync', 'rm', 'rmSync', 'mkdir', 'mkdirSync'];
const READ_METHODS = ['readFile', 'readFileSync', 'readdir', 'readdirSync', 'stat', 'statSync'];

function guard(name, original) {
  return function (p, ...rest) {
    const target = typeof p === 'string' || Buffer.isBuffer(p) || p instanceof URL ? String(p) : '(non-path argument)';
    const ok = withinSandbox(target);
    record('fs.' + name, { path: target }, !ok);
    if (!ok) {
      const err = new Error('Sandbox: fs.' + name + ' outside the sandbox directory is refused, not executed (' + target + ')');
      const cb = rest[rest.length - 1];
      if (typeof cb === 'function') return cb(err);
      throw err;
    }
    return original.call(fs, p, ...rest);
  };
}
for (const m of WRITE_METHODS.concat(READ_METHODS)) {
  if (typeof fs[m] === 'function') fs[m] = guard(m, fs[m]);
}

function sampleFor(schema) {
  if (!schema || typeof schema !== 'object') return 'sandbox-test';
  switch (schema.type) {
    case 'string': return 'sandbox-test';
    case 'number':
    case 'integer': return 1;
    case 'boolean': return true;
    case 'array': return [];
    case 'object': {
      const out = {};
      for (const k of Object.keys(schema.properties || {})) out[k] = sampleFor(schema.properties[k]);
      return out;
    }
    default: return 'sandbox-test';
  }
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out after ' + ms + 'ms')), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

(async () => {
  const report = { loaded: false, tools: [], events: [], error: null };
  try {
    const resolved = require.resolve(armPath);
    delete require.cache[resolved];
    const arm = require(resolved);
    report.loaded = true;
    for (const tool of arm.tools || []) {
      const entry = { name: tool.name, ok: false, error: null, resultPreview: null };
      try {
        const args = sampleFor(tool.inputSchema);
        const result = await withTimeout(Promise.resolve(tool.handler(args)), 3000);
        entry.ok = true;
        entry.resultPreview = String(Array.isArray(result) ? JSON.stringify(result) : result).slice(0, 200);
      } catch (e) {
        entry.error = e.message;
      }
      report.tools.push(entry);
    }
  } catch (e) {
    report.error = 'Could not load the arm: ' + e.message;
  }
  report.events = events;
  process.stdout.write('\n__OCTO_SANDBOX_REPORT__' + JSON.stringify(report) + '\n');
})();
