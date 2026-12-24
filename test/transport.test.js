'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-transport-'));
const secret = crypto.randomBytes(24).toString('hex');
let child, port;
const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
const send = async (payload) => {
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  const body = await response.text();
  return { status: response.status, headers: response.headers, result: body ? JSON.parse(body) : null };
};
const raw = (chunks) => new Promise((resolve, reject) => {
  const req = http.request({ host:'127.0.0.1', port, path:'/mcp', method:'POST', headers:{ authorization:`Bearer ${secret}`, 'content-type':'application/json' } }, (res) => {
    const parts = []; res.on('data', c => parts.push(c));
    res.on('end', () => resolve({status:res.statusCode, result:JSON.parse(Buffer.concat(parts).toString('utf8'))}));
  });
  req.on('error', reject); req.write(chunks[0]);
  setTimeout(() => req.end(chunks[1]), 35);
});
before(async () => {
  // Allocate a free loopback port; the child never reads users' files or configured integrations.
  const probe = http.createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  port = probe.address().port; await new Promise(resolve => probe.close(resolve));
  child = spawn(process.execPath, [path.join(__dirname,'..','server.js')], {
    env: { PATH:process.env.PATH, HOME:dir, OCTO_ARMS_SECRET:secret, OCTO_ARMS_PORT:String(port), OCTO_ARMS_HOST:'127.0.0.1', OCTO_ARMS_ARMS:'memory', OCTO_ARMS_MEMORY_FILE:path.join(dir,'memory.json'), OCTO_ARMS_ENV:path.join(dir,'no.env') },
    stdio:['ignore','pipe','pipe'],
  });
  try {
    await new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>reject(new Error('local server readiness timeout')),5000);
      let output = '';
      child.stdout.on('data', chunk => { output += chunk; if (output.includes('Octo-Arms ready')) { clearTimeout(timer); resolve(); } });
      child.once('exit',code=>{clearTimeout(timer);reject(new Error('server exit '+code));});
      child.once('error',err=>{clearTimeout(timer);reject(err);});
    });
  } catch(e){ child.kill(); throw e; }
});
after(async()=>{if(child && child.exitCode===null){const exited=once(child,'exit'); child.kill(); await exited;} fs.rmSync(dir,{recursive:true,force:true});});

test('split UTF-8 across chunks retains original evidence and title', async () => {
  const title='অসমীয়া café 🌱';
  const json=Buffer.from(JSON.stringify(rpc(1,'tools/call',{name:'memory_save',arguments:{type:'note',title,summary:'synthetic note'}})));
  const cut=json.indexOf(Buffer.from('অ'))+1;
  const result=await raw([json.subarray(0,cut),json.subarray(cut)]);
  assert.equal(result.status,200);
  assert.match(result.result.result.content[0].text,new RegExp(title));
  const search=await send(rpc(2,'tools/call',{name:'memory_search',arguments:{query:'café'}}));
  assert.ok(search.result.result.content[0].text.includes(title));
});
test('malformed bytes are parse errors instead of corrupted JSON',async()=>{
  const p=Buffer.from('{"jsonrpc":"2.0","id":3,"method":"');
  const r=await raw([Buffer.concat([p,Buffer.from([0xc3])]),Buffer.from('"}')]);
  assert.equal(r.status,400); assert.equal(r.result.error.code,-32700);
});
test('malformed envelopes cannot dispatch a write',async()=>{
  const maliciousShape={id:4,method:'tools/call',params:{name:'memory_save',arguments:{type:'note',title:'shouldnotexistxyz',summary:'no'}}};
  const r=await send(maliciousShape); assert.equal(r.result.error.code,-32600); assert.equal(r.result.id,null);
  const invalidParams=await send(rpc(5,'tools/call',{name:'memory_save',arguments:[]}));
  assert.equal(invalidParams.result.error.code,-32602);
  const found=await send(rpc(6,'tools/call',{name:'memory_search',arguments:{query:'shouldnotexistxyz'}}));
  assert.match(found.result.result.content[0].text,/No matching memory/);
});
test('valid notifications remain silent and mixed batches respond to valid calls',async()=>{
  let r=await send({jsonrpc:'2.0',method:'notifications/initialized'});assert.equal(r.status,202);assert.equal(r.result,null);
  r=await send([null,{jsonrpc:'2.0',method:'notifications/initialized'},rpc('ok','ping')]);
  assert.equal(r.status,200);assert.equal(r.result.length,2);assert.equal(r.result[0].error.code,-32600);assert.equal(r.result[1].id,'ok');
});
test('empty and oversized batches refuse the whole list without partial writes',async()=>{
  const empty=await send([]);assert.equal(empty.status,400);assert.equal(empty.result.error.code,-32600);
  const list=Array.from({length:33},(_,i)=>rpc(i,'tools/call',{name:'memory_save',arguments:{type:'note',title:'batchrejectedxyz '+i,summary:'no'}}));
  const r=await send(list);assert.equal(r.status,400);assert.match(r.result.error.message,/exceeds/);
  const found=await send(rpc(100,'tools/call',{name:'memory_search',arguments:{query:'batchrejectedxyz'}}));
  assert.match(found.result.result.content[0].text,/No matching memory/);
});
test('MCP responses prevent caching, referrers and frame embedding',async()=>{
  const r=await send(rpc(101,'ping'));assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('referrer-policy'),'no-referrer');assert.equal(r.headers.get('x-frame-options'),'DENY');assert.equal(r.headers.get('x-content-type-options'),'nosniff');
});
