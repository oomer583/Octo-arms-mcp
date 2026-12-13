'use strict';

// A real loopback MCP client with a disposable server and two independent
// test identities. No host .env, installed arms, real memory or webhooks.
// This scripted fixture acts as both the client and the human test harness.
// Do not use it to approve anything on an existing instance.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const input = 'Servo\nBattery\nServo';
const output = '- [ ] Servo\n- [ ] Battery';
const next = '  Wheel \nCable\nWheel';
const notes = [
  { type:'project', title:'Robotics fair', summary:'School club demo. Pack the robot and spare parts.' },
  { type:'decision', title:'Use the side entrance', summary:'The main doors have steps. The cart needs a ramp.', links:[{ target:'m1', relation:'access for' }] },
  { type:'event', title:'Meet at 8:15', summary:'Bring the kit before the doors open.', links:[{ target:'m1', relation:'setup for' }] },
];

async function demo(log = async () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-demo-'));
  const secret = randomBytes(24).toString('hex');
  const human = randomBytes(24).toString('hex');
  const env = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
    OCTO_ARMS_PORT: '0', OCTO_ARMS_HOST: '127.0.0.1', OCTO_ARMS_ENV: path.join(dir,'empty.env'),
    OCTO_ARMS_ARMS:'memory,approval,recipes', OCTO_ARMS_HOME:dir,
    OCTO_ARMS_SECRET: secret, OCTO_ARMS_APPROVE_SECRET:human };
  let child, base, n = 0;
  async function start() {
    child = spawn(process.execPath, [path.resolve(__dirname, '../server.js')], { cwd:dir, env, stdio:['ignore','pipe','inherit'] });
    const [ready] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(8000) });
    const match = String(ready).match(/ready on 127\.0\.0\.1:(\d+)/);
    assert.ok(match, 'Disposable server did not start');
    base = 'http://127.0.0.1:' + match[1];
    return rpc('initialize', { protocolVersion:'2025-06-18', clientInfo:{name:'octo-demo',version:'1'}, capabilities:{} });
  }
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child, 'close');
    child.kill();
    await closed;
  }
  async function post(route, key, data) {
    const r = await fetch(base + route, { method:'POST', redirect:'error', signal:AbortSignal.timeout(6000),
      headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + key }, body:JSON.stringify(data) });
    assert.equal(r.status, 200);
    return r.json();
  }
  async function rpc(method, params) {
    const { result, error } = await post('/mcp', secret, {jsonrpc:'2.0', id:++n, method, params});
    assert.ok(!error, error?.message);
    return result;
  }
  async function call(name, args) {
    const r = await rpc('tools/call', {name, arguments:args});
    const t = r.content[0].text;
    assert.ok(!r.isError, t);
    return t;
  }
  const discovery = async () => (await rpc('tools/list', {})).tools.map(t => t.name);
  const receipt = msg => msg.match(/id ([0-9a-f]{8})/)[1];
  const decide = (action, id) => post('/approve', human, {action, id});
  try {
    const { serverInfo, protocolVersion } = await start();
    await log('start',{serverInfo,protocolVersion});
    const saved = [];
    for (const note of notes) saved.push(await call('memory_save',note));
    await log('save',saved);
    await stop();
    await start();
    const query = 'robotics fair';
    const recall = JSON.parse(await call('memory_recall',{query}));
    assert.deepEqual(recall.results.map(r=>r.id), ['m1','m2','m3']);
    await log('recall',recall);
    const examples = [{input,output}];
    const initial = JSON.parse(await call('recipe_preview',{ examples }));
    assert.equal(initial.candidates.length, 2);
    await log('first',{input,output,initial});
    const answer = initial.question.options.find(o => o.output === '- [ ] Motor\n- [ ] wire');
    assert.ok(answer);
    examples.push({input:initial.question.input, output:answer.output});
    const final = JSON.parse(await call('recipe_preview',{ examples }));
    assert.deepEqual(final.candidates, [['trim','unique','checklist']]);
    await log('next',{...examples[1],final});
    const name = 'pack_list';
    const before = await discovery();
    const rejected = receipt(await call('recipe_propose',{name,examples}));
    const decision = await decide('deny',rejected);
    assert.equal(decision.state,'denied');
    await log('deny',{decision,before,after:await discovery()});
    assert.deepEqual(await discovery(), before);
    const id = receipt(await call('recipe_propose',{name,examples}));
    const pending = JSON.parse(await call('approval_status',{id}));
    assert.equal(pending.state, 'pending');
    assert.deepEqual(await discovery(), before);
    const {args:review} = await decide('review', id);
    await log('review',{pending,review});
    const approval = await decide('approve',id);
    assert.equal(approval.state,'done');
    const after = await discovery();
    assert.ok(after.includes('arm_pack_list'));
    await log('approve',{approval,before,after});
    const result = await call('arm_pack_list',{text:next});
    await log('run',{next,result});
    assert.equal(result,'- [ ] Wheel\n- [ ] Cable');
    await stop();
    await start();
    const persisted = await call('arm_pack_list',{text:next});
    assert.equal(persisted,result);
    const deletion = receipt(await call('recipe_remove',{name}));
    assert.equal((await decide('approve',deletion)).state,'done');
    assert.deepEqual(await discovery(), before);
    await log('restart',{persisted,result,removed:!(await discovery()).includes('arm_pack_list')});
    return {serverInfo,protocolVersion,notes,saved,query,recall,examples,initial,final,before,denied:true,id,pending,
      review,approval,after,next,result,persisted,removed:true};
  } finally {
    await stop();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}

if (require.main === module) demo().then(r => {
  if (process.argv.includes('--json')) return console.log(JSON.stringify(r,null,2));
  console.log('Octo-Arms • disposable local MCP session • scripted test approver');
  console.log('Saved 3 notes, restarted, recalled ' + r.query);
  for (const item of r.recall.results) console.log('  ' + item.id, item.title, '·', item.via?.relation || item.matches.join(' + '));
  console.log('Teach a packing list. ' + r.initial.searched + ' possible rules → 2 matches.');
  console.log('A second example leaves one rule:',r.final.candidates[0].join(' → '));
  console.log('First request denied. No new tool. Second request', r.id, '→', r.pending.state, '→',r.approval.state);
  console.log('Newly discovered arm_pack_list returned on fresh input:\n' + r.result);
  console.log('Restart verified. Removal verified. Temporary data discarded.');
}).catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { demo };
