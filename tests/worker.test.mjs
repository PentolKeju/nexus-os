import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {create,heartbeat,task} from './harness.mjs';
import {storage,now} from '../src/core.js';
import {sweep} from '../src/tasks.js';
import {totp} from '../src/auth.js';
let f,r,devices=[],login;
const post=(path,body,expect=200)=>r(path,'POST',body,'',expect);
const poll=(d,changes={},expected=200)=>r('device/poll','POST',{...heartbeat,...changes},d.token,expected);
const pair=async name=>{const d=await post('devices',{name});devices.push(d);return d};
const clear=async()=>{
  for(const d of devices)await r('devices/'+d.id,'DELETE');
  devices=[];
};
async function queue(opts={}){
  const t=await post('tasks',{...task,...opts});
  await post('tasks/'+t.id+'/approve',{status:'approval'});
  return t.id;
}
before(async()=>{f=await create();r=f.request;});
after(async()=>{if(f)await f.dispose()});
test('TOTP matches RFC 6238 SHA1 truncated to six digits',async()=>{
  assert.equal(await totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',1),'287082');
});
test('private routes, origin protection, login and replay',async()=>{
  for (const path of ['state','workspace','ledger','ledger/export','notes/1'])await r(path,'GET',null,'',401);
  await r('login','POST',{},'',403,{Origin:'https://foreign.test'});
  await post('login',{password:'bad',code:'000000'},401);
  login=await f.login();
  await post('login',login,401);
  const state=await r('state');
  assert.equal(state.agents.length,6);
  assert.equal(state.tasks.length,0);
});
test('roles can be added, edited and removed',async()=>{
  const a=await post('agents',{name:'Example',department:'QA',instructions:'Draft a concise plan.'});
  await r('agents/'+a.id,'PUT',{name:'Test B',department:'QA',instructions:'Use supplied evidence.'});
  assert.equal((await r('state')).agents.find(x=>x.id===a.id).name,'Test B');
  await r('agents/'+a.id,'DELETE');
});
test('notes and projects, reject insecure links, unlink without losing a task',async()=>{
  const n=await post('notes',{title:'Note',body:'Test fixture'});
  await r('notes/'+n.id,'PUT',{title:'Note',body:'Updated text'});
  assert.equal((await r('notes/'+n.id)).body,'Updated text');
  await r('notes/'+n.id,'DELETE');
  await post('projects',{name:'x',url:'http://invalid.test/'},400);
  const p=await post('projects',{name:'Project',url:'https://example.com'});
  const t=await post('tasks',{...task,mode:'manual'});
  await r('tasks/'+t.id+'/project','PUT',{project_id:p.id});
  assert.equal((await r('workspace')).task_projects[t.id],p.id);
  await r('projects/'+p.id,'DELETE');
  assert.equal((await r('workspace')).task_projects[t.id],null);
  await post('tasks/'+t.id+'/result',{result:'Manual result'});
  await post('tasks/'+t.id+'/approve',{status:'review'});
  assert.equal((await r('tasks/'+t.id)).status,'done');
  assert.equal(await r('tasks/'+t.id+'/download'),'Manual result');
});
test('CSV headers must contain four distinct fields, even when quoted',()=>{
  const summarize=vm.runInNewContext(readFileSync('public/static/cash.js','utf8')+'\ncashSummary');
  const row='\r\n2026-12-31,"delivery, downtown",expense,3.20';
  assert.throws(()=>summarize('"date,description",type,amount'+row),/Use date/);
  assert.throws(()=>summarize('date,description,"type,amount"'+row),/Use date/);
  assert.match(summarize('"date","description","type","amount"'+row),/Net -3\.20/);
});
test('CSV groups cents by calendar month regardless of input order',()=>{
  const summarize=vm.runInNewContext(readFileSync('public/static/cash.js','utf8')+'\ncashSummary');
  const result=summarize([
    'date,description,type,amount',
    '2026-01-01,Shipping,expense,0.10',
    '2025-12-31,Order,income,2.99',
    '2026-01-02,Order,income,0.09'
  ].join('\n'));
  assert.match(result,/Net 2\.98\n\nMonthly net\n2025-12  2\.99\n2026-01  -0\.01$/);
});
test('CSV processed in browser, totals only stored, strict dates and exact cents',async()=>{
  const summarize=vm.runInNewContext(readFileSync('public/static/cash.js','utf8')+'\ncashSummary');
  const summary=summarize('date,description,type,amount\n2026-01-01,"private, memo",income,1.10\n2026-01-02,lunch,expense,0.01');
  assert.match(summary,/Net 1\.09/);
  assert.throws(()=>summarize('date,description,type,amount\n2026-02-30,x,income,9'));
  assert.throws(()=>summarize('date,description,type,amount\n2026-02-22,x,income,1e9'));
  assert(!summary.includes('private'));
  const t=await post('tasks',{...task,mode:'finance',prompt:'sensitive input',summary});
  const item=await r('tasks/'+t.id);
  assert.equal(item.result,summary);
  assert(!item.prompt.includes('sensitive'));
});
test('journal balances, rejects duplicates and reverses only once',async()=>{
  const e={day:'2026-12-15',memo:'=test',lines:[{account_id:'cash',debit:'12.10'},{account_id:'income',credit:'12.1'}]};
  await post('journal',{...e,lines:[e.lines[0],{account_id:'income',credit:'9'}]},400);
  await post('journal',{...e,lines:[e.lines[0],{account_id:'cash',credit:'12.10'}]},400);
  const j=await post('journal',e);
  assert.equal((await r('ledger')).total_credit,1210);
  assert.match(await r('ledger/export'),/'=test/);
  await post('journal/'+j.id+'/reverse',{day:e.day});
  await post('journal/'+j.id+'/reverse',{day:e.day},409);
  assert((await r('ledger')).accounts.every(x=>x.debit===x.credit));
});
test('requires approval, cannot forge a completion, protected token',async()=>{
  const a=await pair('PC'),b=await pair('Laptop');
  const t=await post('tasks',{...task,memory:'Use standard layout'});
  assert.equal((await poll(a)).job,null);
  await post('tasks/'+t.id+'/approve',{status:'approval'});
  const job=(await poll(a)).job;
  assert.equal(job.memory,'Use standard layout');
  assert.deepEqual(job.agents.map(a=>a.name),['Engineering','Quality Review']);
  assert(!JSON.stringify(await r('state')).includes(a.token));
  await r('device/finish','POST',{...job,result:'bad'},b.token,409);
  await r('device/progress','POST',{...job,step:2},a.token);
  assert.equal((await r('tasks/'+t.id)).step,2);
  await r('device/finish','POST',{...job,result:'local draft'},a.token);
  await r('device/finish','POST',{...job,result:'second copy'},a.token,409);
  await post('tasks/'+t.id+'/approve',{status:'approval'},409);
  await post('tasks/'+t.id+'/approve',{status:'review'});
  assert.equal((await r('tasks/'+t.id)).result,'local draft');
  await clear();
  await poll(a,{},401);
});
test('auto selects lower load, matching model and power',async()=>{
  const a=await pair('PC'),b=await pair('Laptop');
  const cfg={models:['qwen3.5:4b','qwen2.5-coder:7b'],engine:'hermes'};
  await poll(a,cfg);
  const id=await queue();
  assert.equal((await poll(b,{charging:false,free:2000})).job,null);
  const job=(await poll(a,cfg)).job;
  assert.equal(job.id,id);assert.equal(job.used_model,'qwen2.5-coder:7b');assert.equal(job.engine,'hermes');
  await clear();
  assert.equal((await r('tasks/'+id)).status,'failed');
});
test('offline, battery pause and explicit model or device wait',async()=>{
  const a=await pair('PC'),b=await pair('Laptop');
  const id=await queue({target:b.id,model:'qwen2.5-coder:7b'});
  const models=['qwen2.5-coder:7b'];
  assert.equal((await poll(a,{models})).job,null);
  assert.equal((await poll(b)).job,null);
  assert.equal((await poll(b,{models,ready:false,reason:'On battery'})).job,null);
  assert.equal((await r('tasks/'+id)).status,'queued');
  assert.equal((await poll(b,{models})).job.id,id);
  await clear();
});
test('two simultaneous clients receive at most one lease for one task',async()=>{
  const a=await pair('PC'),b=await pair('Laptop');
  const id=await queue();
  const leases=(await Promise.all([poll(a),poll(b)])).filter(x=>x.job);
  assert.equal(leases.length,1);
  assert.equal(leases[0].job.id,id);
  await clear();
});
test('expired device lease requires explicit retry and blocks late writes',async()=>{
  const a=await pair('PC');
  const id=await queue(),job=(await poll(a)).job;
  await f.db.prepare("UPDATE tasks SET deadline=1 WHERE id=?").bind(id).run();
  assert.equal((await poll(a)).job,null);
  assert.equal((await r('tasks/'+id)).status,'failed');
  await post('tasks/'+id+'/retry',{target:'auto'});
  assert.equal((await poll(a)).job,null);
  await post('tasks/'+id+'/approve',{status:'approval'});
  const next=(await poll(a)).job;
  assert.notEqual(job.lease,next.lease);
  await r('device/finish','POST',{...job,result:'stale'},a.token,409);
  await r('device/finish','POST',{...next,result:'new'},a.token);
  await clear();
});
test('schedule coalesces missed intervals and still needs approval',async()=>{
  const j=await post('schedules',{...task,title:'Recurring',first_run:new Date(Date.now()+3600000).toISOString(),interval_hours:4});
  const t=now()+35000;
  await sweep(storage(f.db),t);await sweep(storage(f.db),t);
  const items=await f.db.prepare("SELECT status FROM tasks WHERE title='Recurring'").all();
  assert.deepEqual(items.results,[{status:'approval'}]);

  await r('schedules/'+j.id,'PUT',{enabled:false});
  await r('schedules/'+j.id,'DELETE');
});
test('logout invalidates dashboard session',async()=>{
  await post('logout',{});
  await r('state','GET',null,'',401);
});
