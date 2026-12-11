'use strict';
// Lets Octo-Arms grow its own arms from a proposed one, without turning that into a path
// to arbitrary command execution on the host. Three things all have to hold before a new
// arm ever runs:
//   1. The proposed code is scanned for anything that could run OS commands or arbitrary
//      code (child_process, vm, worker_threads, inspector, process.binding, eval, the
//      Function constructor) and must parse as JavaScript and export { tools: [...] },
//      like every other arm. Nothing is written if this fails.
//   2. What passes is written to a STAGING file (outside arms/) that a human can open and
//      read in full before deciding anything.
//   3. Moving it from staging into arms/ goes through the approval gate (lib/gate.js): a
//      human approves on a separate channel the model never holds. The new arm still
//      needs Octo-Arms restarted afterwards to actually load (arms load once at startup).
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ARMS_DIR = path.join(__dirname, '..', 'arms');
const home = () => process.env.OCTO_ARMS_HOME || path.join(os.homedir(), '.octo-arms');
const pendingDir = () => path.join(home(), 'pending-arms');

const NAME_RE = /^[a-z][a-z0-9_]*$/;
const RESERVED = new Set(['_example', 'index']);

// Each entry blocks a way to run OS commands or arbitrary code, not a word in a comment
// or string. A false positive (rejecting harmless code that merely mentions one of these)
// just means the proposal is refused; that is the safe direction to fail in.
const BLOCKED_PATTERNS = [
  { re: /require\(\s*['"`](?:node:)?child_process['"`]\s*\)/, why: 'requires child_process (can run OS commands)' },
  { re: /require\(\s*['"`](?:node:)?vm['"`]\s*\)/, why: 'requires vm (can run arbitrary code)' },
  { re: /require\(\s*['"`](?:node:)?worker_threads['"`]\s*\)/, why: 'requires worker_threads (can run arbitrary code)' },
  { re: /require\(\s*['"`](?:node:)?inspector['"`]\s*\)/, why: 'requires inspector (debugger/process control)' },
  { re: /\bimport\s*\(\s*['"`](?:node:)?(?:child_process|vm|worker_threads|inspector)['"`]/, why: 'dynamically imports child_process, vm, worker_threads or inspector' },
  { re: /\bfrom\s*['"`](?:node:)?(?:child_process|vm|worker_threads|inspector)['"`]/, why: 'imports child_process, vm, worker_threads or inspector' },
  { re: /\bprocess\s*\.\s*binding\s*\(/, why: 'calls process.binding, a low-level escape hatch' },
  { re: /\beval\s*\(/, why: 'calls eval' },
  { re: /\bFunction\s*\(/, why: 'calls the Function constructor (builds code from a string)' },
];

function validateName(name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    throw new Error('name must be lowercase letters, digits and underscores, starting with a letter (e.g. weather).');
  }
  if (RESERVED.has(name)) throw new Error('"' + name + '" is a reserved name.');
  if (fs.existsSync(path.join(ARMS_DIR, name + '.js'))) {
    throw new Error('arms/' + name + '.js already exists. Pick another name.');
  }
}

function scanCode(code) {
  if (typeof code !== 'string' || !code.trim()) throw new Error('code must be a non-empty string.');
  const hits = BLOCKED_PATTERNS.filter((p) => p.re.test(code)).map((p) => p.why);
  if (hits.length) {
    throw new Error('Refused: this code ' + hits.join('; ') + '. Arms may not run OS commands or arbitrary code.');
  }
  try {
    new vm.Script(code, { filename: 'proposed-arm.js' }); // parses only, never runs
  } catch (e) {
    throw new Error('Does not parse as JavaScript: ' + e.message);
  }
  if (!/module\.exports\s*=\s*\{[\s\S]*tools/.test(code)) {
    throw new Error('Must export { tools: [...] }, like every other arm (see arms/_example.js).');
  }
}

// Validate and stage the code where a human can open and read it in full. Writes nothing
// to arms/ itself - that only happens through commit(), after approval.
function stage(name, code) {
  validateName(name);
  scanCode(code);
  fs.mkdirSync(pendingDir(), { recursive: true });
  const dest = path.join(pendingDir(), name + '.js');
  fs.writeFileSync(dest, code);
  return dest;
}

// Called only from the approved gate action (see arms/selfdev.js): move the already
// staged, already scanned file into arms/. Re-checked in case anything changed between
// propose and approve (for example the name was taken by something else in the meantime).
function commit(name) {
  const staged = path.join(pendingDir(), name + '.js');
  if (!fs.existsSync(staged)) throw new Error('No staged code found for ' + name + ' (it may have expired or been cleared).');
  const code = fs.readFileSync(staged, 'utf8');
  validateName(name);
  scanCode(code);
  fs.mkdirSync(ARMS_DIR, { recursive: true });
  const tmp = path.join(ARMS_DIR, '.' + name + '.tmp');
  fs.writeFileSync(tmp, code);
  fs.renameSync(tmp, path.join(ARMS_DIR, name + '.js'));
  fs.rmSync(staged, { force: true });
  return 'Wrote arms/' + name + '.js. Restart Octo-Arms (node server.js) for it to load - arms load once at startup.';
}

function list() {
  return fs.readdirSync(ARMS_DIR).filter((f) => f.endsWith('.js') && !f.startsWith('_')).map((f) => f.slice(0, -3)).sort();
}

module.exports = { validateName, scanCode, stage, commit, list, pendingDir, BLOCKED_PATTERNS };
