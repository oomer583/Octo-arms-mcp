'use strict';
// A presentation mode for the disposable end-to-end check. Only the lines
// printed here are recorded, never URLs, HTTP headers, tokens or IDs.
const { demo } = require('./demo');
const say = (...lines) => console.log(lines.join('\n'));
const pause = n => new Promise(resolve => setTimeout(resolve, n));
const screen = async (cmd,...lines) => {
  process.stdout.write('\x1b[2J\x1b[H');
  say('> '+cmd);
  for(const line of lines) { await pause(160); say(line); }
  await pause(350);
};
async function log(event,r) {
  switch (event) {
    case 'start': return screen('initialize',r.serverInfo.name+'  v'+r.serverInfo.version,
      'protocol   '+r.protocolVersion,'transport  HTTP on loopback','mode       disposable test server');
    case 'save': return screen('memory_save  × 3', ...r.map(v=>v.split('\n')[0].split(' (')[0]));
    case 'recall': return screen('memory_recall  "robotics fair"',...r.results.map(x=>x.id+'   '+x.title),
      '','m2   '+r.results[1].via.relation+'  '+r.results[1].via.to,'m3   '+r.results[2].via.relation+'   '+r.results[2].via.to);
    case 'first': return screen('recipe_preview', 'input     '+r.input.split('\n').join('  /  '),
      'output    '+r.output.split('\n').join('  /  '),'',r.initial.searched+' rules searched',...r.initial.candidates.map(steps=>'match     '+steps.join(' → ')));
    case 'next': return screen('recipe_preview  + example', 'input     '+r.input.split('\n').map(x=>JSON.stringify(x)).join('  '),
      'output    '+r.output.split('\n').join('  /  '),'',r.final.candidates.length+' rule matches both examples',r.final.candidates[0].join(' → '));
    case 'deny': return screen('recipe_propose  pack_list', 'decision   '+r.decision.state,'tools      '+r.before.length+' before  /  '+r.after.length+' after',
      'installed  '+r.after.includes('arm_pack_list'));
    case 'review':return screen('approval_status', 'state      '+r.pending.state, 'tool       '+r.review.name, 'examples   '+r.review.examples_checked, 'steps      '+r.review.steps.join(' → '));
    case 'approve':return screen('tools/list', 'decision   '+r.approval.state,'tools      '+r.before.length+' before  /  '+r.after.length+' after','added      '+r.after.filter(x=>!r.before.includes(x)).join(', '));
    case 'run':return screen('arm_pack_list', 'input    '+r.next.split('\n').map(x=>JSON.stringify(x)).join('  '),'',...r.result.split('\n'));
    case 'restart':return screen('arm_pack_list  after restart', ...r.persisted.split('\n'),'','same output   '+(r.persisted===r.result),'removed       '+r.removed);
  }
}
demo(log).catch(e=>{console.error(e.message);process.exitCode=1});
