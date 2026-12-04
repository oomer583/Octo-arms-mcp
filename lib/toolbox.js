'use strict';
// Octo-Arms's own tools folder. Programs installed here live in <OCTO_ARMS_HOME>/tools and are
// started by full path. Nothing is added to the system PATH and nothing outside this folder is touched.
//
// Downloads only come from official GitHub release URLs (host allow-list, checked on every redirect)
// and the archive must match the sha256 published next to it. Note: the archive and its checksum come
// from the same place, so this catches corrupt or swapped downloads, not a compromised release.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const HOSTS = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const MAX_ARCHIVE = 200 * 1024 * 1024;
const SEMVER = /^\d+\.\d+\.\d+$/;

const REGISTRY = {
  deno: {
    repo: 'denoland/deno',
    bin: process.platform === 'win32' ? 'deno.exe' : 'deno',
    versionRe: /deno (\d+\.\d+\.\d+)/,
    asset() {
      const sys = { linux: 'unknown-linux-gnu', darwin: 'apple-darwin', win32: 'pc-windows-msvc' }[process.platform];
      const cpu = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
      if (!sys || !cpu || (process.platform === 'win32' && cpu !== 'x86_64')) {
        throw new Error('There is no official build for ' + process.platform + '/' + process.arch + '.');
      }
      return 'deno-' + cpu + '-' + sys + '.zip';
    },
  },
};

const home = () => process.env.OCTO_ARMS_HOME || path.join(os.homedir(), '.octo-arms');
const toolsDir = () => path.join(home(), 'tools');
const currentFile = () => path.join(toolsDir(), 'current.json');

function readCurrent() {
  try { return JSON.parse(fs.readFileSync(currentFile(), 'utf8')) || {}; } catch { return {}; }
}
function writeCurrent(obj) {
  fs.mkdirSync(toolsDir(), { recursive: true });
  const tmp = currentFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, currentFile());
}

function toolBin(name) {
  const t = REGISTRY[name];
  const cur = readCurrent()[name];
  if (!t || !cur || !SEMVER.test(String(cur.version))) return null;
  const p = path.join(toolsDir(), name, cur.version, t.bin);
  return fs.existsSync(p) ? p : null;
}

async function getAllowed(url, fetchFn, limit) {
  let u = url;
  for (let hop = 0; hop < 5; hop++) {
    const p = new URL(u);
    if (p.protocol !== 'https:' || !HOSTS.has(p.hostname)) throw new Error('Blocked download host: ' + p.hostname);
    const r = await fetchFn(u, { redirect: 'manual', signal: AbortSignal.timeout(120000) });
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      if (!loc) throw new Error('Redirect without a location.');
      u = new URL(loc, u).toString();
      continue;
    }
    if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + p.hostname);
    if (Number(r.headers.get('content-length') || 0) > limit) throw new Error('Download is larger than the allowed limit.');
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > limit) throw new Error('Download is larger than the allowed limit.');
    return buf;
  }
  throw new Error('Too many redirects.');
}

async function latestVersion(name, fetchFn) {
  const t = REGISTRY[name];
  const r = await fetchFn('https://github.com/' + t.repo + '/releases/latest', { redirect: 'manual', signal: AbortSignal.timeout(30000) });
  const m = (r.headers.get('location') || '').match(/\/tag\/v(\d+\.\d+\.\d+)$/);
  if (!m) throw new Error('Could not read the latest version of ' + name + '.');
  return m[1];
}

const run = (file, args) => new Promise((resolve, reject) =>
  execFile(file, args, { timeout: 120000, windowsHide: true }, (e, out) => (e ? reject(e) : resolve(String(out)))));

async function defaultExtract(zip, outDir) {
  if (process.platform === 'linux') await run('unzip', ['-o', '-q', zip, '-d', outDir]);
  else await run('tar', ['-xf', zip, '-C', outDir]); // Windows 10+ and macOS ship a tar that reads zip
}
async function defaultProbe(bin, t) {
  const out = await run(bin, ['--version']);
  const m = out.match(t.versionRe);
  return m ? m[1] : null;
}

function switchTo(name, version) {
  const cur = readCurrent();
  const prev = cur[name] && cur[name].version;
  cur[name] = { version, previous: prev && prev !== version ? prev : (cur[name] && cur[name].previous) || null };
  writeCurrent(cur);
}

async function install(name, version, deps = {}) {
  const d = { fetch: globalThis.fetch, extract: defaultExtract, probe: defaultProbe, ...deps };
  const t = REGISTRY[name];
  if (!t) throw new Error('Unknown tool: ' + name);
  if (version && !SEMVER.test(String(version))) throw new Error('Version must look like 1.2.3.');
  const v = version || await latestVersion(name, d.fetch);
  const dest = path.join(toolsDir(), name, v);

  if (fs.existsSync(path.join(dest, t.bin))) {
    switchTo(name, v);
    return name + ' ' + v + ' was already downloaded. Switched to it.';
  }

  const base = 'https://github.com/' + t.repo + '/releases/download/v' + v + '/' + t.asset();
  const zip = await getAllowed(base, d.fetch, MAX_ARCHIVE);
  const sumText = (await getAllowed(base + '.sha256sum', d.fetch, 4096)).toString('utf8');
  const want = (sumText.trim().split(/\s+/)[0] || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(want)) throw new Error('The checksum file was not understood. Nothing was installed.');
  const got = crypto.createHash('sha256').update(zip).digest('hex');
  if (got !== want) throw new Error('Checksum mismatch. Nothing was installed.');

  fs.mkdirSync(toolsDir(), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(toolsDir(), '.tmp-'));
  try {
    const zipPath = path.join(tmp, 'pkg.zip');
    fs.writeFileSync(zipPath, zip);
    const out = path.join(tmp, 'out');
    fs.mkdirSync(out);
    await d.extract(zipPath, out);
    const bin = path.join(out, t.bin);
    if (!fs.existsSync(bin)) throw new Error('The archive did not contain ' + t.bin + '. Nothing was installed.');
    if (process.platform !== 'win32') fs.chmodSync(bin, 0o755);
    const reported = await d.probe(bin, t);
    if (reported !== v) throw new Error('The new program reports version ' + reported + ', expected ' + v + '. Not switched.');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(out, dest);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  switchTo(name, v);
  const prev = readCurrent()[name].previous;
  return 'Installed ' + name + ' ' + v + ' into the Octo-Arms tools folder.' + (prev ? ' Previous version ' + prev + ' is kept; toolbox_rollback returns to it.' : '');
}

function rollback(name) {
  const t = REGISTRY[name];
  if (!t) throw new Error('Unknown tool: ' + name);
  const cur = readCurrent();
  const e = cur[name];
  if (!e || !e.previous || !fs.existsSync(path.join(toolsDir(), name, e.previous, t.bin))) throw new Error('There is no previous version to return to.');
  cur[name] = { version: e.previous, previous: e.version };
  writeCurrent(cur);
  return name + ' is back on ' + e.previous + ' (was ' + e.version + ').';
}

async function status(probeSystem) {
  const cur = readCurrent();
  const out = {};
  for (const name of Object.keys(REGISTRY)) {
    let installed = [];
    try { installed = fs.readdirSync(path.join(toolsDir(), name)).filter((x) => SEMVER.test(x)); } catch { /* none yet */ }
    out[name] = {
      toolbox_current: (cur[name] && cur[name].version) || null,
      toolbox_previous: (cur[name] && cur[name].previous) || null,
      toolbox_downloaded: installed,
      system: probeSystem ? await probeSystem(name) : undefined,
    };
  }
  return { home: home(), tools: out };
}

module.exports = { REGISTRY, install, rollback, status, toolBin, getAllowed, latestVersion, toolsDir };
