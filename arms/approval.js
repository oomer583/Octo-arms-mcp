'use strict';
// Lets the model read the state of a gated action. It cannot approve anything.
const gate = require('../lib/gate');

const tools = [
  {
    name: 'approval_status',
    description: 'Check a pending action by id: pending, done, failed, denied, expired or unknown. Read only. Approving is done by the human on a separate channel; you cannot do it.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: async ({ id }) => JSON.stringify(gate.status(id)),
  },
];

module.exports = { tools };
