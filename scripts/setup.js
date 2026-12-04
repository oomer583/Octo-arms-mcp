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
  console.error('Octa-Arms needs Node 18.15 or newer. You have ' + process.versions.node + '. Install a newer Node from https://nodejs.org and run this again.');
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
text = text.replace(/^OCTA_ARMS_SECRET=.*$/m, 'OCTA_ARMS_SECRET=' + secret)
           .replace(/^OCTA_ARMS_APPROVE_SECRET=.*$/m, 'OCTA_ARMS_APPROVE_SECRET=' + approve);
fs.mkdirSync(root, { recursive: true });
fs.writeFileSync(envFile, text, { mode: 0o600 });

const port = (text.match(/^OCTA_ARMS_PORT=(\d+)/m) || [])[1] || '3333';
console.log('Created ' + envFile);
console.log('');
console.log('1. Start Octa-Arms:        node server.js');
console.log('2. Your MCP address:     http://127.0.0.1:' + port + '/mcp/' + secret);
console.log('   (Treat it like a password. Anyone with it can use your memory arm.)');
console.log('3. Approving actions:    the second secret in .env, OCTA_ARMS_APPROVE_SECRET.');
console.log('   Never give it to the AI. See "Approval gate" in the README.');
console.log('');
console.log('Optional, in .env: OCTA_ARMS_LOG_DIRS (logs the diagnose tool may read),');
console.log('OCTA_ARMS_WEBHOOK_URL (target of webhook_send).');
console.log('Do not paste .env, either secret, or the MCP address into chats or issues.');
