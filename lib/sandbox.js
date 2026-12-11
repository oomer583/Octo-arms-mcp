'use strict';
// Actually runs a proposed arm once, for real, but inside total isolation: a throwaway
// directory standing in for the real one, and an environment with only placeholder
// secrets - the "fake folder, fake credentials" test environment this exists to provide.
// This is on top of scanCode and describeCode (lib/selfdev.js), not instead of them: it
// catches what reading code or scanning text cannot - does it actually run, does it throw
// on realistic input, what does it try to call at runtime - while making sure a fully
// "successful" network call or file write touches nothing real.
//
// Stated plainly rather than buried: this isolates secrets, the filesystem and the network
// as THIS PROJECT'S OWN CODE touches them (fetch, fs.*, see lib/sandbox-harness.js) - it
// does not sandbox the OS process itself. It is defense in depth, not a container; a
// determined arm that found some other way to reach outside it (raw sockets, a native
// addon) is not stopped by this. The human approval step still exists on top of all of it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const HARNESS = path.join(__dirname, 'sandbox-harness.js');
const TIMEOUT_MS = Number(process.env.OCTO_ARMS_SANDBOX_TIMEOUT_MS) || 8000;

// Used to be an explicit list of secret env var names to fake out - found (via a security
// test against the live /mcp/demo connection) to silently miss any secret added later
// without also being added here, which is exactly what happened: OCTO_ARMS_DISCORD_WEBHOOK_URL
// and the Telegram vars were added to lib/notify.js in this same project without ever being
// added here, so a sandboxed arm could read and return their REAL values - to an anonymous
// demo caller, before any human approval. Fail-closed instead: anything whose NAME looks
// secret-shaped is faked by default; only an explicit, reviewed allowlist of genuinely
// non-secret vars the harness itself needs is ever let through as-is.
const SECRET_NAME_RE = /SECRET|TOKEN|KEY|PASSWORD|PASS\b|CREDENTIAL|WEBHOOK|CHAT_ID|AUTH/i;
const SAFE_PASSTHROUGH = new Set([
  'PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'NODE_ENV', 'TMPDIR', 'TEMP', 'TMP',
  'OCTO_ARMS_PUBLIC_URL', 'OCTO_ARMS_DEMO_RATE_LIMIT', 'OCTO_ARMS_SANDBOX_TIMEOUT_MS',
  'OCTO_ARMS_APPROVAL_TTL_MIN',
]);

function fakedEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (SAFE_PASSTHROUGH.has(k) || !SECRET_NAME_RE.test(k)) env[k] = v;
    else env[k] = k.includes('URL') ? '' : 'sandbox-fake-' + k.toLowerCase() + '-not-real';
  }
  return env;
}

async function run(stagedPath, armName) {
  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-arms-sandbox-'));
  try {
    const copy = path.join(sandboxDir, armName + '.js');
    fs.copyFileSync(stagedPath, copy);
    const env = {
      ...fakedEnv(),
      OCTO_ARMS_HOME: sandboxDir,
      OCTO_ARMS_MEMORY_FILE: path.join(sandboxDir, 'memory.json'),
    };
    const child = spawn(process.execPath, [HARNESS, copy, sandboxDir], { cwd: sandboxDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const killer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    const exitCode = await new Promise((resolve) => child.on('close', resolve));
    clearTimeout(killer);

    const m = out.match(/__OCTO_SANDBOX_REPORT__(\{[\s\S]*\})\s*$/);
    if (!m) {
      return { ran: false, summary: [
        'Sandbox test did not finish cleanly (exit code ' + exitCode + ').',
        err ? 'stderr: ' + err.slice(0, 300) : 'No output to explain why - it may have been killed for taking too long.',
      ] };
    }
    return { ran: true, summary: summarize(JSON.parse(m[1])) };
  } catch (e) {
    return { ran: false, summary: ['Sandbox test failed to run at all: ' + e.message] };
  } finally {
    fs.rmSync(sandboxDir, { recursive: true, force: true });
  }
}

function summarize(report) {
  const lines = [];
  if (report.error) {
    lines.push('Did not load in the sandbox: ' + report.error);
    return lines;
  }
  if (!report.tools.length) lines.push('Loaded with no tools exported.');
  for (const t of report.tools) {
    lines.push(t.ok
      ? 'Tool "' + t.name + '" ran with a sample input and returned: ' + t.resultPreview
      : 'Tool "' + t.name + '" threw an error with a sample input: ' + t.error);
  }
  const blocked = report.events.filter((e) => e.blocked);
  if (blocked.length) {
    lines.push('Reached outside the sandbox during the test (blocked, nothing real happened):');
    for (const e of blocked) lines.push('- ' + e.kind + ': ' + JSON.stringify(e.detail));
  }
  const allowed = report.events.filter((e) => !e.blocked);
  if (allowed.length) lines.push(allowed.length + ' call(s) during the test stayed inside the sandbox directory.');
  return lines;
}

module.exports = { run, fakedEnv, SECRET_NAME_RE };
