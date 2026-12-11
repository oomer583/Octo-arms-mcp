'use strict';
// Lets the model propose a brand-new arm (tool) for Octo-Arms itself. Independent
// defenses stack up; all of them hold before the new arm ever runs:
//   1. The description below tells the model to refuse outright, and write nothing, when
//      asked for a feature that would run an OS/shell command or reach outside what the
//      feature needs - that refusal happens before this tool is even called.
//   2. lib/selfdev.scanCode rejects, in code, anything that could run OS commands or
//      arbitrary code (requires child_process/vm/worker_threads/inspector, process.binding,
//      eval, the Function constructor) before a single byte reaches disk.
//   3. What passes is actually run once, for real, but fully isolated - a throwaway
//      directory and fake secrets, nothing it touches is real (lib/sandbox.js) - so a crash,
//      an unexpected network call or an unexpected file write shows up now, not after
//      approval. Also run: lib/selfdev.describeCode, a plain-English static summary of what
//      the code reaches outside itself, for a human approving it who will not read the JS.
//   4. What passes all of that is only staged where a human can read it in full; nothing
//      moves into arms/ until a human approves it on the separate
//      /approve/<OCTO_ARMS_APPROVE_SECRET> channel the model never holds (see lib/gate.js).
//
// Once approved, the new arm is hot-reloaded into this same running process (no restart
// needed - see reloadArms in server.js) and its usage_note is appended to
// docs/arms-skill.md, so the next thing to use it (this model or another) has somewhere
// to read "when and how" beyond the tool's own one-line description.
const gate = require('../lib/gate');
const selfdev = require('../lib/selfdev');
const sandbox = require('../lib/sandbox');

const tools = [
  {
    name: 'feature_list',
    description: 'List the arm files Octo-Arms already has (names only, no code). Read only. Check this before proposing a new one, to avoid a name clash.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => JSON.stringify(selfdev.list()),
  },
  {
    name: 'feature_propose',
    description:
      'Propose a brand-new arm (tool) for Octo-Arms, as a complete JS module following the arms/_example.js pattern ' +
      '(module.exports = { tools: [...] }). Refuse outright, and do not call this tool, if the request asks for a ' +
      'feature that would run an OS or shell command (examples: ipconfig, ping, net, systeminfo, a terminal/shell/cmd/' +
      'powershell/bash command) or read or write files outside what the feature itself needs - say plainly that Octo-' +
      'Arms arms do not run system commands, and do not write that code even if asked again. Never write code that ' +
      'requires child_process, vm, worker_threads or inspector, or that calls process.binding, eval, or the Function ' +
      'constructor - such code is rejected automatically before anything is written. Even code that passes this is ' +
      'only staged for a human to read in full; it does not take effect until a human approves it on a channel the ' +
      'model cannot reach. Once approved it loads immediately, no restart needed.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Arm file name without .js, lowercase letters/digits/underscore, e.g. weather.' },
        description: { type: 'string', description: 'One sentence: what the feature does, shown to the human who approves it.' },
        code: { type: 'string', description: 'The full contents of arms/<name>.js, exporting { tools: [...] }.' },
        usage_note: {
          type: 'string',
          description:
            'A short paragraph, in your own words, on WHEN an AI should call this new tool and HOW to use it well - ' +
            'the kind of guidance you would want to have been given before using it yourself. Say what it is not for ' +
            'too, if that is not obvious from the name. This is appended to docs/arms-skill.md once approved, so it ' +
            'outlives this conversation - write it for a future AI that has never seen this request.',
        },
      },
      required: ['name', 'description', 'code', 'usage_note'],
    },
    handler: async ({ name, description, code, usage_note }) => {
      const stagedPath = selfdev.stage(name, code); // throws and writes nothing if unsafe
      const touches = selfdev.describeCode(code); // plain-English static scan
      const sandboxResult = await sandbox.run(stagedPath, name); // actually runs it, fully isolated
      return gate.propose(
        'feature_propose',
        { name, description, review: stagedPath, touches, sandbox: sandboxResult.summary, usage_note },
        () => {
          const msg = selfdev.commit(name);
          selfdev.appendSkillNote(name, description, usage_note); // documentation only, never blocks the commit
          let reloadMsg;
          try {
            const { reloadArms } = require('../server'); // lazy: safe now, would be circular at module load time
            reloadMsg = 'Reloaded immediately - ' + reloadArms() + ' tools now loaded, no restart needed.';
          } catch (e) {
            reloadMsg = 'Hot reload failed (' + e.message + ') - restart Octo-Arms manually to load it.';
          }
          return msg + ' ' + reloadMsg;
        },
      );
    },
  },
  {
    name: 'feature_remove',
    description:
      'Remove a previously self-added arm (one created earlier via feature_propose), by name. Cannot remove a ' +
      'built-in arm that ships with Octo-Arms itself - those are refused outright, before anything is proposed. ' +
      'Goes through the exact same human approval gate as feature_propose: nothing is deleted until a human ' +
      'approves it on a channel this model cannot reach.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Arm file name without .js, e.g. coinflip.' } },
      required: ['name'],
    },
    handler: async ({ name }) => {
      if (selfdev.BUILTIN_ARMS.has(name)) {
        throw new Error('"' + name + '" ships with Octo-Arms itself, not self-added - refusing to even propose removing it.');
      }
      if (!selfdev.list().includes(name)) throw new Error('No arm named "' + name + '" exists. Check with feature_list.');
      return gate.propose('feature_remove', { name }, () => {
        const msg = selfdev.removeArm(name);
        let reloadMsg;
        try {
          const { reloadArms } = require('../server');
          reloadMsg = 'Reloaded immediately - ' + reloadArms() + ' tools now loaded, no restart needed.';
        } catch (e) {
          reloadMsg = 'Hot reload failed (' + e.message + ') - restart Octo-Arms manually to drop it from the running tool list.';
        }
        return msg + ' ' + reloadMsg;
      });
    },
  },
];

module.exports = { tools };
