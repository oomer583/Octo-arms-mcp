'use strict';
// Lets the model read the state of a gated action. It cannot approve anything.
const gate = require('../lib/gate');

const tools = [
  {
    name: 'approval_status',
    description: 'Read an action receipt by id. Pending is waiting for a human; running is approved but unfinished. Check again for either state. Done, failed, denied and expired are final. Receipts include a review deadline and timestamps. Unknown means no receipt, not success. Read only; only the human can approve.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: async ({ id }) => JSON.stringify(gate.status(id)),
  },
];

module.exports = { tools };
