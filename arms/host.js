'use strict';
// Host arm: read-only status of the machine Octo-Arms runs on. Works on Windows, macOS and Linux.
const os = require('os');
const fs = require('fs');

function cpuSnapshot() {
  return os.cpus().map(c => c.times);
}

async function cpuPercent() {
  const a = cpuSnapshot();
  await new Promise(r => setTimeout(r, 400));
  const b = cpuSnapshot();
  let idle = 0, total = 0;
  for (let i = 0; i < a.length; i++) {
    const ta = Object.values(a[i]).reduce((x, y) => x + y, 0);
    const tb = Object.values(b[i]).reduce((x, y) => x + y, 0);
    idle += b[i].idle - a[i].idle;
    total += tb - ta;
  }
  return total > 0 ? Math.round((1 - idle / total) * 100) : 0;
}

function disk() {
  try {
    const root = process.platform === 'win32' ? (process.env.SystemDrive || 'C:') + '\\' : '/';
    const s = fs.statfsSync(root);
    const free = (s.bavail * s.bsize) / 2 ** 30;
    const total = (s.blocks * s.bsize) / 2 ** 30;
    return 'Disk ' + root + ': ' + free.toFixed(1) + ' GB free / ' + total.toFixed(1) + ' GB';
  } catch {
    return 'Disk: unavailable on this Node version (needs 18.15+)';
  }
}

async function hostStatus() {
  const totalMem = os.totalmem() / 2 ** 30;
  const freeMem = os.freemem() / 2 ** 30;
  const up = os.uptime();
  return [
    'Host: ' + os.hostname() + ' (' + os.platform() + ' ' + os.arch() + ')',
    'CPU: ' + (await cpuPercent()) + '% across ' + os.cpus().length + ' cores',
    'RAM: ' + (totalMem - freeMem).toFixed(1) + ' / ' + totalMem.toFixed(1) + ' GB in use',
    disk(),
    'Uptime: ' + Math.floor(up / 3600) + ' h ' + Math.floor((up % 3600) / 60) + ' min',
    'Octo-Arms: running',
  ].join('\n');
}

const tools = [
  {
    name: 'host_status',
    description: 'Report the status of the machine running Octo-Arms: CPU, RAM, free disk space, uptime. Read-only; changes nothing.',
    inputSchema: { type: 'object', properties: {} },
    handler: hostStatus,
  },
];

module.exports = { tools };
