'use strict';
// JavaScript needs a trusted operator. No proposal is imported, run or
// written to disk before approval. For bounded transformations use recipes.
const gate = require('../lib/gate');
const selfdev = require('../lib/selfdev');

const reload = () => require('../server').reloadArms();
const armName = {
  type: 'string', pattern: '^[a-z][a-z0-9_]{0,63}$',
  description: 'Filename without .js, e.g. weather.',
};

function reviewText(value, field, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    throw new Error(field + ' must be a nonempty string of up to ' + limit + ' characters.');
  }
  selfdev.validateReviewText(value);
}

function propose({ name, description, code, usage_note }) {
  reviewText(description, 'description', 500);
  reviewText(usage_note, 'usage_note', 2000);
  gate.list(); // release expired name reservations before checking for duplicates
  const candidate = selfdev.stage(name, code);
  const review = Object.freeze({
    name, description, sha256: candidate.sha256, code, usage_note,
    touches: Object.freeze(selfdev.describeCode(code)),
    review: 'Syntax checked only. Approving runs this JavaScript with the server’s full permissions. Read the complete source and imports.',
  });
  return gate.propose('feature_propose', review, () => {
    const result = selfdev.commit(candidate, reload);
    try {
      selfdev.appendSkillNote(name, description, usage_note);
    } catch {
      return result + ' The arm is active, but its usage note could not be saved.';
    }
    return result;
  }, () => selfdev.discard(candidate));
}

function remove({ name }) {
  gate.list();
  const candidate = selfdev.stageRemoval(name);
  return gate.propose('feature_remove', Object.freeze({ name, sha256: candidate.sha256 }),
    () => selfdev.removeArm(candidate, reload),
    () => selfdev.discard(candidate));
}

const tools = [
  {
    name: 'feature_list',
    description: 'List arm filenames on disk without their source. Use tools/list for active tools.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => JSON.stringify(selfdev.list()),
  },
  {
    name: 'feature_propose',
    description:
      'Disabled by default. Prefer recipe_propose when possible. Only propose trusted JavaScript at the owner’s express request. ' +
      'Never generate shell commands, arbitrary code runners, secrets or unnecessary file or network access. ' +
      'Static checks do not execute the source. Approval installs it with full server permissions.',
    inputSchema: {
      type: 'object',
      properties: {
        name: armName,
        description: { type: 'string', maxLength: 500, description: 'Explain the behaviour and any side effects to the reviewer.' },
        code: { type: 'string', maxLength: 65536, description: 'Complete CommonJS module exporting { tools: [...] }. At most 64 KiB of UTF-8.' },
        usage_note: { type: 'string', maxLength: 2000, description: 'When and how to use this tool, including limitations. Saved after installation.' },
      },
      required: ['name', 'description', 'code', 'usage_note'],
    },
    handler: async (args) => propose(args),
  },
  {
    name: 'feature_remove',
    description: 'Request removal of a custom JavaScript arm by filename. Built-ins are protected. Approval checks the file digest before removal.',
    inputSchema: { type: 'object', properties: { name: armName }, required: ['name'] },
    handler: async (args) => remove(args),
  },
];

module.exports = { tools };
