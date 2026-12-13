'use strict';
const fs=require('node:fs'), path=require('node:path'), os=require('node:os'), crypto=require('node:crypto'), {spawn}=require('node:child_process'), assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]), out=path.resolve(process.argv[3]);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'octo-film-')), secret=crypto.randomBytes(24).toString('hex'), approval=crypto.randomBytes(24).toString('hex'), base='http://127.0.0.1:34331';
let child, next=0, scenes=[];
const env={PATH:process.env.PATH,HOME:dir,OCTO_ARMS_SECRET:secret,OCTO_ARMS_APPROVE_SECRET:approval,OCTO_ARMS_HOST:'127.0.0.1',OCTO_ARMS_PORT:'34331',OCTO_ARMS_HOME:dir,OCTO_ARMS_MEMORY_FILE:path.join(dir,'memory.json'),OCTO_ARMS_ENV:path.join(dir,'none.env')};
async function start(){child=spawn(process.execPath,['server.js'],{cwd:root,env,stdio:['ignore','pipe','inherit']});await new Promise((resolve,reject)=>{let t=setTimeout(()=>reject(Error('startup timeout')),10000);child.stdout.on('data',d=>{if(String(d).includes('Octo-Arms ready')){clearTimeout(t);resolve()}});child.once('exit',c=>{clearTimeout(t);reject(Error('server exit '+c))})});}
async function stop(){if(!child)return;let p=child;child=null;await new Promise(r=>{p.once('exit',r);p.kill()});}
async function rpc(method,params={}){let r=await fetch(base+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++next,method,params})});assert.equal(r.status,200);let j=await r.json();assert(!j.error,JSON.stringify(j.error));return j.result}
async function call(name,args={}){let r=await rpc('tools/call',{name,arguments:args});assert(!r.isError,JSON.stringify(r));return r.content[0].text}
async function review(action,id){let r=await fetch(base+'/approve/'+approval,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,id})});assert.equal(r.status,200);return r.json()}
const names=async()=>(await rpc('tools/list')).tools.map(t=>t.name);
function scene(title,subtitle,lines){scenes.push({title,subtitle,lines:lines.map(String).join('\n').replaceAll(secret,'[redacted]').replaceAll(approval,'[redacted]').replaceAll(root,'[checkout]').replaceAll(dir,'[temp]').split('\n')});}
(async()=>{try{
assert.equal(require(path.join(root,'package.json')).version,'0.3.0');
await start();let init=await rpc('initialize');let before=await names();assert.equal(before.length,18);
scene('Connect to Octo-Arms','Real loopback MCP • v0.3.0 • isolated test client',['> initialize',JSON.stringify(init.serverInfo),'> tools/list',before.length+' tools available']);
let a=await call('memory_save',{type:'project',title:'Robotics fair',summary:'Pack the robot and spare parts.'});
let b=await call('memory_save',{type:'decision',title:'Use the side entrance',summary:'The cart needs a ramp.',links:[{target:'m1',relation:'access for'}]});
let c=await call('memory_save',{type:'event',title:'Meet at 8:15',summary:'Bring the kit before the doors open.',links:[{target:'m1',relation:'setup for'}]});
scene('Save a connected plan','Fictional school club data',['> memory_save × 3',a,b,c]);
await stop();await start();let found=await call('memory_search',{query:'robotics fair'});assert.match(found,/m1/);
scene('Recall after a restart','The local JSON memory survives a fresh process',['> restart server','> memory_search "robotics fair"',found]);
let got=await call('memory_get',{id:'m1',depth:1});assert.match(got,/m2/);assert.match(got,/m3/);
scene('Follow the graph','Search first, then open the node and its links',['> memory_get m1',got]);
let code="module.exports = {tools:[{name:'pack_list',description:'Make a unique checklist',inputSchema:{type:'object',properties:{items:{type:'string'}},required:['items']},handler:async ({items})=>[...new Set((items||'').split('\\n').map(s=>s.trim()).filter(Boolean))].map(s=>'- [ ] '+s).join('\\n')} ]};";
let args={name:'demo_pack_arm',description:'Trim and deduplicate packing items',code,usage_note:'Use for newline-separated packing items to make a checklist.'};
let p=await call('feature_propose',args);assert.match(p,/NOT EXECUTED/);let id=p.match(/id ([0-9a-f]{8})/)[1];let status=JSON.parse(await call('approval_status',{id}));assert.equal(status.state,'pending');
scene('Propose a new arm','The client supplies JavaScript; v0.3 scans, tests and stages it',['> feature_propose demo_pack_arm','> approval_status',JSON.stringify(status),'Tool present: '+(await names()).includes('pack_list')]);
await review('deny',id);let denied=JSON.parse(await call('approval_status',{id}));assert.equal(denied.state,'denied');assert(!(await names()).includes('pack_list'));
scene('The reviewer can say no','Scripted reviewer with a separate approval key',['> reviewer: deny',JSON.stringify(denied),'Tools before: '+before.length,'Tools after: '+(await names()).length]);
p=await call('feature_propose',args);id=p.match(/id ([0-9a-f]{8})/)[1];let done=await review('approve',id);assert.equal(done.state,'done');let after=await names();assert(after.includes('pack_list'));
scene('Approval adds the arm','Same running process; no restart',['> reviewer: approve',done.result,'> tools/list',before.length+' → '+after.length+' tools','New tool: pack_list']);
let result=await call('pack_list',{items:'  Wheel \nCable\nWheel'});assert.equal(result,'- [ ] Wheel\n- [ ] Cable');
scene('Use it on fresh input','Actual MCP output from the newly installed JavaScript arm',['> pack_list','  Wheel / Cable / Wheel','',result]);
await stop();await start();let persisted=await call('pack_list',{items:'  Wheel \nCable\nWheel'});assert.equal(persisted,result);
let rm=await call('feature_remove',{name:'demo_pack_arm'});let rid=rm.match(/id ([0-9a-f]{8})/)[1];let removed=await review('approve',rid);assert.equal(removed.state,'done');assert(!(await names()).includes('pack_list'));
scene('Persistence and removal','Restart verified; removal separately approved',['> restart server','> pack_list',persisted,'> feature_remove / reviewer: approve','Tool present: '+(await names()).includes('pack_list')]);
fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'session.json'),JSON.stringify({version:'0.3.0',source:'8fcd7892aa398300b44fbe7d9e6d9213745aec94',reviewer:'scripted test client; no live human or model',scenes},null,2));console.log('Verified '+scenes.length+' scenes');
}finally{await stop();fs.rmSync(dir,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
