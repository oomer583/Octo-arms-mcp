'use strict';
// Template for a new arm. Copy this file, remove the leading underscore from the name
// (for example arms/weather.js) and restart Octa-Arms. Files starting with "_" are ignored.
//
// An arm exports { tools: [...] }. Each tool needs:
//   name         unique, snake_case
//   description  tell the model WHEN to use it, and what it must never do
//   inputSchema  JSON Schema for the arguments
//   handler      async (args) => string  (or an array of MCP content blocks)
//
// Rules for arms that change things (send, delete, post, restart):
//   - Do not rely on the description alone to stop dangerous calls. Enforce it in code,
//     for example with a required `confirm: true` argument and an allow-list of targets.
//   - Never build shell commands from tool arguments.

const tools = [
  {
    name: 'echo',
    description: 'Return the given text. Example arm; safe to delete.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    handler: async ({ text }) => String(text),
  },
];

module.exports = { tools };
