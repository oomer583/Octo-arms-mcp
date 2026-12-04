'use strict';
// Octa-Arms's own tools folder (see lib/toolbox.js). Installing or switching versions changes
// the machine, so those tools are approval-gated: nothing happens until the human approves.
const gate = require('../lib/gate');
const toolbox = require('../lib/toolbox');
const { execFile } = require('child_process');

const names = () => Object.keys(toolbox.REGISTRY);

function probeSystem(name) {
  const t = toolbox.REGISTRY[name];
  return new Promise((resolve) => {
    execFile(name, ['--version'], { timeout: 8000, windowsHide: true }, (err, out) => {
      if (err) return resolve(null);
      const m = String(out).match(t.versionRe);
      resolve(m ? m[1] : null);
    });
  });
}

const tools = [
  {
    name: 'toolbox_status',
    description: 'Show which tools Octa-Arms has in its own tools folder and which versions are installed on the system. Read only.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => JSON.stringify(await toolbox.status(probeSystem), null, 2),
  },
  {
    name: 'toolbox_update',
    description: 'Install or update a tool in Octa-Arms\'s own tools folder from its official release, with checksum verification. Needs human approval first on a separate channel; tell the human the approval id and wait. Does not touch the system installation. Supported tools: ' + names().join(', ') + '.',
    inputSchema: {
      type: 'object',
      properties: {
        tool: { type: 'string', enum: names() },
        version: { type: 'string', description: 'Optional, like 2.3.0. Default: latest release.' },
      },
      required: ['tool'],
    },
    handler: async ({ tool, version }) => {
      if (!toolbox.REGISTRY[tool]) throw new Error('Unknown tool. Supported: ' + names().join(', '));
      if (version !== undefined && !/^\d+\.\d+\.\d+$/.test(String(version))) throw new Error('Version must look like 1.2.3.');
      return gate.propose('toolbox_update', { tool, version: version || 'latest' }, () => toolbox.install(tool, version));
    },
  },
  {
    name: 'toolbox_rollback',
    description: 'Return a tool in Octa-Arms\'s tools folder to the previous version. Needs human approval first.',
    inputSchema: { type: 'object', properties: { tool: { type: 'string', enum: names() } }, required: ['tool'] },
    handler: async ({ tool }) => {
      if (!toolbox.REGISTRY[tool]) throw new Error('Unknown tool. Supported: ' + names().join(', '));
      return gate.propose('toolbox_rollback', { tool }, async () => toolbox.rollback(tool));
    },
  },
];

module.exports = { tools };
