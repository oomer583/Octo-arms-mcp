'use strict';

// Persist only a validated, bounded list of operation names, never examples,
// generated JS, paths, descriptions or model-authored instructions.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const synthesis = require('./synthesis');
const gate = require('./gate');
const remote = require('./remoterecipes');

const directory = () => process.env.OCTO_ARMS_RECIPE_DIR || path.join(process.cwd(), 'data', 'recipes');
const maxTools = 32;
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const format = record => JSON.stringify(record) + '\n';
const exampleSchema = {
  type: 'array', minItems: 1, maxItems: 4, items: {
    type: 'object', required: ['input', 'output'], additionalProperties: false,
    properties: { input: { type: 'string', maxLength: 1024 }, output: { type: 'string', maxLength: 4096 } },
  },
};
const nameSchema = { type: 'string', pattern: '^[a-z][a-z0-9_]{0,30}$' };
const schema = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });

function checkedName(value) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_]{0,30}$/.test(value))
    throw new Error('Use a short lowercase name such as pack_list, without arm_.');
  return value;
}

function filename(name) { return path.join(directory(), checkedName(name) + '.json'); }

function read(name) {
  const file = filename(name);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > 512) throw new Error('Invalid recipe file.');
  const raw = fs.readFileSync(file, 'utf8');
  const item = JSON.parse(raw);
  const steps = synthesis.validSteps(item.steps);
  if (!steps.length || format({ version: 1, name, steps }) !== raw) throw new Error('Invalid recipe record.');
  return { name, steps, raw, sha256: hash(raw) };
}

function list() {
  let files;
  try { files = fs.readdirSync(directory()); } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  return files.filter(f => f.endsWith('.json')).sort();
}

function loadTools() {
  const tools = [];
  for (const f of list()) {
    if (tools.length >= maxTools) break;
    try {
      const { name, steps } = read(f.slice(0, -5));
      tools.push({
        name: 'arm_' + name,
        description: 'Approved, local line transformation: ' + steps.join(' → ') + '. Returns plain text, no external actions.',
        inputSchema: schema({ text: { type: 'string', maxLength: 4096 } }, ['text']),
        handler: ({ text }) => synthesis.run(steps, text),
      });
    } catch {
      console.warn('Skipped an invalid recipe. Check the local recipes directory.');
    }
  }
  return tools;
}

// The app has a single writer. Publish a complete file exclusively, then
// refresh discovery. A conflicting name must leave the previous tools intact.
function install(record, reload) {
  const file = filename(record.name);
  fs.mkdirSync(directory(), { recursive: true, mode: 0o700 });
  if (list().length >= maxTools) throw new Error('Recipe limit reached. Remove an unused tool first.');
  try {
    require('./upstash').install(file, format(record));
  } catch (e) {
    if (e.code === 'EEXIST') throw new Error('That name is already in use.');
    throw e;
  }
  try { reload(); } catch (e) { fs.unlinkSync(file); throw e; }
  // Mirror off-box (fire-and-forget): the local file is already live either way.
  if (remote.configured()) {
    remote.push(record.name, format(record)).catch(e => console.error('Remote recipe sync failed for ' + record.name + ' (local copy is safe): ' + e.message));
  }
  return 'Installed arm_' + record.name + '. Refresh tools/list to use it.';
}

function remove(name, sha256, reload) {
  const { raw, sha256: current } = read(name);
  if (current !== sha256) throw new Error('Recipe changed. Review it again.');
  fs.unlinkSync(filename(name));
  try { reload(); } catch (e) {
    fs.writeFileSync(filename(name), raw, { mode: 0o600, flag: 'wx' });
    throw e;
  }
  if (remote.configured()) {
    remote.remove(name).catch(e => console.error('Remote recipe removal failed for ' + name + ' (local removal is done): ' + e.message));
  }
  return 'Removed arm_' + name + '.';
}

function build(reload = () => require('../server').reloadArms()) {
  return [{
    name: 'recipe_preview',
    description: 'Learn a line transformation from synthetic input/output examples. Read only. If multiple rules match, ask the person to choose a question output and append that example. If no rule matches all examples, diagnosis shows which numbered examples conflict and the fewest to revisit. Ask the person to clarify; never silently discard examples.',
    inputSchema: schema({ examples: exampleSchema }, ['examples']),
    handler: ({ examples }) => JSON.stringify(synthesis.infer(examples)),
  }, {
    name: 'recipe_propose',
    description: 'After recipe_preview returns exactly one non-empty rule, request human approval to install it as arm_<name>. Use only synthetic examples. The rule is recalculated and checked here. No arbitrary code.',
    inputSchema: schema({ name: nameSchema, examples: exampleSchema }, ['name', 'examples']),
    handler: ({ name, examples }) => {
      checkedName(name);
      const { candidates } = synthesis.infer(examples);
      if (!candidates.length) throw new Error('No rule matches every example. Check the numbered conflicts in recipe_preview.');
      if (candidates.length !== 1) throw new Error('Ambiguous examples. Ask the user the recipe_preview question first.');
      const steps = candidates[0];
      if (!steps.length) throw new Error('The input is already the requested output.');
      if (fs.existsSync(filename(name))) throw new Error('That name is already in use.');
      const record = { version: 1, name, steps };
      const example = examples[0].input;
      const review = {
        name: 'arm_' + name, steps: steps.slice(), example, output: synthesis.run(steps, example),
        sha256: hash(format(record)), examples_checked: examples.length,
      };
      return gate.propose('recipe_propose', review, () => install(record, reload));
    },
  }, {
    name: 'recipe_remove',
    description: 'Ask the human to remove an installed recipe by short name, e.g. pack_list for arm_pack_list.',
    inputSchema: schema({ name: nameSchema }, ['name']),
    handler: ({ name }) => {
      const { steps, sha256 } = read(name);
      return gate.propose('recipe_remove', { name: 'arm_' + name, steps, sha256 }, () => remove(name, sha256, reload));
    },
  }];
}
module.exports = { build, loadTools, directory };
