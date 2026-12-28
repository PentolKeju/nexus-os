import {check, str, oneOf, id, now, iso, number, file} from './core.js';
import {MODELS, expired} from './devices.js';

const states={manual:'manual',ai:'approval',finance:'review'};
async function draft(s,b) {
  const mode=oneOf(b.mode,Object.keys(states));
  const title=str(b.title,1,120,'title');
  const prompt=mode==='finance'?'CSV processed in the browser. Source rows stay local.':str(b.prompt,1,mode==='ai'?5000:100000,'instructions');
  const summary=mode==='finance'?str(b.summary,1,60000,'summary'):'';
  const memory=mode==='ai'?str(b.memory||'',0,1500,'shared context'):'';
  const target=mode==='ai'?str(b.target||'auto',1,32,'target'):'auto';
  if (target!=='auto') check(await s.row('SELECT id FROM devices WHERE id=?',target),'Select a paired device.');
  const model=mode==='ai'?oneOf(b.model||'auto',['auto',...MODELS]):'auto';
  const ids=b.agent_ids;
  check(Array.isArray(ids)&&ids.length>=1&&ids.length<=3&&new Set(ids).size===ids.length,'Choose 1–3 different agents.');
  const list=await Promise.all(ids.map(key=>s.row('SELECT name,department,instructions FROM agents WHERE id=?',str(key,1,32))));
  check(list.every(Boolean),'Agent not found.');
  return [title,prompt,JSON.stringify(list),mode,target,model,memory,summary];
}

export async function tasks(s,method,key,action,b) {
  const {sql,row,change,db,audit}=s;
  const date=iso();
  if (!key && method==='POST') {
    const uid=id();
    await db.batch([sql(`INSERT INTO tasks(id,title,prompt,agents,mode,target,model,memory,result,status,updated,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,uid,...await draft(s,b),states[b.mode],date,date),audit('task.created',b.title)]);
    return {id:uid};
  }
  if (method==='GET') {
    const task=check(await row(`SELECT id,title,prompt,agents,mode,status,target,model,assigned,device_name,used_model,engine,
      step,attempts,result,error,created,updated,memory FROM tasks WHERE id=?`,key),'Task not found.',404);
    if (action==='download') {
      check(task.result,'No result yet.',409);
      return file(task.result,'nexus-'+key+'.txt');
    }
    return {...task,agents:JSON.parse(task.agents)};
  }
  if (method==='PUT' && action==='project') {
    if(b.project_id!==null) check(await row('SELECT id FROM projects WHERE id=?',str(b.project_id,1,32)),'Unknown project.');
    return change(sql('UPDATE tasks SET project_id=? WHERE id=?',b.project_id,key),'task.project',key);
  }
  check(method==='POST','Unknown action.',404);
  if(action==='result') return change(sql(`UPDATE tasks SET status='review',updated=?,result=? WHERE id=? AND status='manual'`,
    date,str(b.result,1,30000),key),'task.submitted',key);
  if(action==='approve') return change(sql(`UPDATE tasks SET
    status=CASE WHEN status='approval' THEN 'queued' ELSE 'done' END,updated=?
    WHERE id=? AND status IN ('approval','review') AND status=?`,date,key,oneOf(b.status,['approval','review'])),'task.approved',key);
  if(action==='cancel') return change(sql(`UPDATE tasks SET status='cancelled',updated=?
    WHERE id=? AND status IN ('approval','queued','manual','review','failed')`,date,key),'task.cancelled',key);
  if(action==='retry') {
    const target=str(b.target,1,32);
    if(target!=='auto') check(await row('SELECT id FROM devices WHERE id=?',target),'Unknown device.');
    return change(sql(`UPDATE tasks SET status='approval',target=?,assigned=NULL,device_name='',engine='',step=0,
      used_model='',updated=?,error='' WHERE id=? AND status IN ('queued','failed','approval') AND mode='ai'`,target,date,key),
      'task.rerouted',key);
  }
  check(false,'Unknown task action.',404);
}

export async function schedules(s,method,key,b) {
  if(method==='POST' && !key) {
    const start=Math.floor(Date.parse(b.first_run)/1000);
    check(Number.isSafeInteger(start)&&start>now(),'Choose a future start time.');
    check(Number.isInteger(b.interval_hours),'Repeat in whole hours.');
    const uid=id();
    await s.db.batch([s.sql(`INSERT INTO schedules(id,title,prompt,agents,mode,target,model,memory,summary,interval_hours,next_run)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`,uid,...await draft(s,b),number(b.interval_hours,1,720),start),s.audit('schedule.created',b.title)]);
    return {id:uid};
  }
  if(method==='PUT' && typeof b.enabled==='boolean')return s.change(
    s.sql('UPDATE schedules SET enabled=? WHERE id=?',+b.enabled,key),'schedule.updated',key);
  if(method==='DELETE')return s.change(s.sql('DELETE FROM schedules WHERE id=?',key),'schedule.removed',key);
  check(false,'Unknown schedule operation',404);
}
export async function sweep(s, t=now()) {
  const stamp=new Date(t*1000).toISOString();
  const statements=[expired(s,t),s.sql('DELETE FROM sessions WHERE expires<=?',t),
    s.sql('DELETE FROM attempts WHERE until_ts<=?',t)];
  // One occurrence per overdue schedule per tick, even if multiple triggers overlap.
  const due=await s.all('SELECT id,next_run FROM schedules WHERE enabled=1 AND next_run<=? ORDER BY next_run LIMIT 25',t);
  for (const job of due) {
    statements.push(s.sql(`INSERT OR IGNORE INTO tasks(id,title,prompt,agents,mode,target,model,memory,result,status,updated,created,occurrence)
      SELECT ?,title,prompt,agents,mode,target,model,memory,summary,
      CASE mode WHEN 'ai' THEN 'approval' WHEN 'manual' THEN 'manual' ELSE 'review' END,?,?,?
      FROM schedules WHERE enabled=1 AND id=? AND next_run=?`,
      id(),stamp,stamp,job.id+'-'+job.next_run,job.id,job.next_run),
      s.sql(`UPDATE schedules SET next_run=next_run+(CAST((?-next_run)/(interval_hours*3600) AS INTEGER)+1)*interval_hours*3600
      WHERE enabled=1 AND id=? AND next_run=?`,t,job.id,job.next_run));
  }
  await s.db.batch(statements);
}
