import {now,iso,secret,hash,id,check,str,number,oneOf} from './core.js';

export const MODELS = ['qwen3.5:4b','qwen2.5-coder:7b'];
const leaseSeconds = 180;
const freshness = 90;
const expiry = 'The device stopped reporting. Check it before retrying.';
export const expired = ({sql},t) => sql(`UPDATE tasks SET status='failed', error=?, lease=NULL, deadline=NULL,
    updated=? WHERE status='running' AND deadline<=?`, expiry,iso(),t);

export async function manage(s, method, key, body) {
  if (method==='POST' && !key) {
    const name=str(body.name,1,60,'device name'), token=secret(), uid=id();
    check((await s.row('SELECT count(*) AS n FROM devices')).n<8,'Unpair an unused device first.');
    await s.db.batch([s.sql('INSERT INTO devices(id,name,token) VALUES(?,?,?)',uid,name,await hash(token)),s.audit('device.paired',name)]);
    return {id:uid,token};
  }
  if (method==='DELETE' && key) {
    const device=check(await s.row('SELECT name FROM devices WHERE id=?',key),'Unknown device',404);
    // Keep the original target ID. A pinned task must never silently move.
    await s.db.batch([
      s.sql("DELETE FROM devices WHERE id=?",key),
      s.sql(`UPDATE tasks SET status='failed',lease=NULL,deadline=NULL,error='Device unpaired.',updated=?
        WHERE status='running' AND assigned=?`,iso(),key),
      s.audit('device.unpaired',device.name)]);
    return {ok:true};
  }
  check(false,'Unknown device request',404);
}

export async function deviceApi(s,req,action,b) {
  const token=req.headers.get('Authorization')||'';
  check(/^Bearer [0-9a-f]{64}$/.test(token),'Device token required.',401);
  const key=await hash(token.slice(7));
  const dev=check(await s.row('SELECT id,name FROM devices WHERE token=?',key),'Pairing revoked.',401);
  const t=now();
  if (action==='poll') {
    const os=str(b.os,1,80,'system');
    const pct=v=>number(v,0,100);
    const cpu=pct(b.cpu), ram=pct(b.ram),disk=pct(b.disk);
    const battery=b.battery==null?null:pct(b.battery);
    const charging=b.charging==null?null:Number(b.charging===true);
    const gpu=str(b.gpu||'',0,100,'GPU');
    const free=b.free==null?null:number(b.free,0,1000000);
    const vram=b.vram==null?null:number(b.vram,0,1000000);
    const models=MODELS.filter(m=>Array.isArray(b.models) && b.models.includes(m));
    const engine=oneOf(b.engine||'ollama',['ollama','hermes']);
    const ready=b.ready===true && models.length>0;
    const score=Math.round((charging===0?-130:0)+(100-cpu)*0.4+(100-ram)*0.4+
      (free===null?0:Math.min(1,free/6144)*90));
    const reason=ready?'Available':str(b.reason||'Waiting for a local model',1,96,'status');
    const update=s.sql(`UPDATE devices SET os=?,cpu=?,ram=?,disk=?,battery=?,charging=?,gpu=?,vram=?,free=?,
      seen=?,ready=?,engine=?,models=?,score=?,reason=? WHERE id=? AND token=?`,
      os,cpu,ram,disk,battery,charging,gpu,vram,free,t,+ready,engine,JSON.stringify(models),score,reason,dev.id,key);
    if (!ready) { await update.run(); return {job:null}; }
    // Claim and ranking run together inside a D1 transactional batch. A busy device
    // cannot pick up another task, even if two copies of a client are running.
    const lease=secret();
    const statement=s.sql(`UPDATE tasks SET status='running',assigned=?,device_name=?,lease=?,deadline=?,
      updated=?,step=1,attempts=attempts+1,engine=?,error='',used_model=CASE WHEN model!='auto' THEN model
        WHEN instr(agents,'"department":"Engineering"')>0 AND ?=1 THEN 'qwen2.5-coder:7b'
        WHEN ?=1 THEN 'qwen3.5:4b' ELSE 'qwen2.5-coder:7b' END
      WHERE status='queued' AND id=(
        SELECT q.id FROM tasks q WHERE q.status='queued' AND q.mode='ai' AND ?=(
          SELECT d.id FROM devices d WHERE d.ready=1 AND d.seen>?
          AND (q.target='auto' OR d.id=q.target)
          AND (q.model='auto' OR instr(d.models,'"' || q.model || '"')>0)
          AND NOT EXISTS (SELECT 1 FROM tasks active WHERE active.assigned=d.id AND active.status='running')
          ORDER BY d.score DESC, d.seen DESC, d.id ASC LIMIT 1
        ) ORDER BY q.created ASC, q.id LIMIT 1
      ) RETURNING id,prompt,agents,memory,lease,used_model,engine`,dev.id,dev.name,lease,t+leaseSeconds,
      iso(),engine,+models.includes(MODELS[1]),+models.includes(MODELS[0]),dev.id,t-freshness);
    const batch=await s.db.batch([update,expired(s,t),statement]);
    const task=batch[2].results[0];
    if (!task) return {job:null};
    return {job:{...task,agents:JSON.parse(task.agents)}};
  }
  const task=str(b.id,32,32,'task ID'),lease=str(b.lease,64,64,'lease');
  const guard=` WHERE id=? AND assigned=? AND lease=? AND status='running' AND deadline>?
    AND EXISTS (SELECT 1 FROM devices WHERE id=? AND token=?)`;
  const params=[task,dev.id,lease,t,dev.id,key];
  if (action==='progress') {
    const step=oneOf(b.step,[1,2,3]);
    const out=await s.db.batch([
      s.sql(`UPDATE tasks SET deadline=?,step=max(step,?)`+guard,t+leaseSeconds,step,...params),
      s.sql("UPDATE devices SET seen=?, ready=0,reason='Processing' WHERE id=? AND token=?",t,dev.id,key)]);
    check(out[0].meta.changes,'Lease ended. Discard the result.',409);
    return {ok:true};
  }
  if (action==='finish') {
    const failed=b.failed===true;
    const result=failed?'':str(b.result,1,48000,'draft');
    const error=failed?'Local generation failed. Check the device terminal and model availability.':'';
    return s.change(s.sql(`UPDATE tasks SET status=?,result=?,error=?,lease=NULL,deadline=NULL,updated=?`+guard,
      failed?'failed':'review',result,error,iso(),...params),failed?'task.failed':'task.review',dev.name);
  }
  check(false,'Unknown device route.',404);
}
export async function listDevices(s) {
  const list=await s.all(`SELECT id,name,os,cpu,ram,disk,battery,charging,gpu,vram,free,seen,ready,models,engine,reason,
    EXISTS (SELECT 1 FROM tasks t WHERE t.assigned=devices.id AND t.status='running') AS busy
    FROM devices ORDER BY name`);
  return list.map(d=>({...d,online:d.seen>now()-freshness,models:JSON.parse(d.models)}));
}
