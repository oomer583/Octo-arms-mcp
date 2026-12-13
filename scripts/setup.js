'use strict';
// One-command setup: node scripts/setup.js   (or: npm run setup)
// Creates .env with two fresh random secrets. Never overwrites an existing .env.
// Works the same on Windows, macOS and Linux because it only needs Node.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dirArg = process.argv.indexOf('--dir');
const root = dirArg > -1 ? path.resolve(process.argv[dirArg + 1]) : path.join(__dirname, '..');
const envFile = path.join(root, '.env');
const example = path.join(__dirname, '..', '.env.example');

const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 18 || (maj === 18 && min < 15)) {
  console.error('Octo-Arms needs Node 18.15 or newer. You have ' + process.versions.node + '. Install a newer Node from https://nodejs.org and run this again.');
  process.exit(1);
}

if (fs.existsSync(envFile)) {
  console.log('.env already exists, so nothing was changed: ' + envFile);
  console.log('Delete it first if you want fresh secrets.');
  process.exit(0);
}

const secret = crypto.randomBytes(24).toString('hex');
const approve = crypto.randomBytes(24).toString('hex');
let text = fs.readFileSync(example, 'utf8');
text = text.replace(/^OCTO_ARMS_SECRET=.*$/m, 'OCTO_ARMS_SECRET=' + secret)
           .replace(/^OCTO_ARMS_APPROVE_SECRET=.*$/m, 'OCTO_ARMS_APPROVE_SECRET=' + approve);
fs.mkdirSync(root, { recursive: true });
fs.writeFileSync(envFile, text, { mode: 0o600, flag: 'wx' });

const port = (text.match(/^OCTO_ARMS_PORT=(\d+)/m) || [])[1] || '3333';
console.log('Created ' + envFile);
console.log('');
console.log('1. Start Octo-Arms:        node server.js');
console.log('2. Your MCP address:      http://127.0.0.1:' + port + '/mcp');
console.log('   Use OCTO_ARMS_SECRET from .env as the Bearer token in your MCP client.');
console.log('3. Review requests at:    http://127.0.0.1:' + port + '/review');
console.log('   Enter the request ID and the separate OCTO_ARMS_APPROVE_SECRET there.');
console.log('Keep both secrets private. Never paste .env into chats, recordings or issues.');
