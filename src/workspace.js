import {str,check,id,iso} from './core.js';
import {listDevices} from './devices.js';

export async function state(s) {
  const [agents,tasks,devices,audit]=await Promise.all([
    s.all('SELECT * FROM agents ORDER BY name'),
    s.all(`SELECT id,title,mode,status,created,updated,agents,target,model,device_name,step,project_id FROM tasks
      ORDER BY created DESC,id DESC LIMIT 200`),listDevices(s),
    s.all('SELECT event,detail,created FROM audit ORDER BY id DESC LIMIT 30')]);
  for (const t of tasks) t.agents=JSON.parse(t.agents).map(a=>a.name);
  return {agents,tasks,devices,audit,owner:'Mikhael',ai_ready:true,provider:'Local AI',model:'Auto'};
}
export async function workspace(s) {
  const [projects,schedules,notes,pairs]=await Promise.all([
    s.all('SELECT * FROM projects ORDER BY name'),
    s.all('SELECT id,title,mode,interval_hours,next_run,enabled,target,model FROM schedules ORDER BY next_run'),
    s.all('SELECT id,title,updated FROM notes ORDER BY updated DESC'),
    s.all('SELECT id,project_id FROM tasks ORDER BY created DESC,id DESC LIMIT 200')]);
  return {projects,schedules,notes,task_projects:Object.fromEntries(pairs.map(t=>[t.id,t.project_id]))};
}
export async function edit(s,method,resource,key,b) {
  const {sql,row,change}=s;
  check(['notes','projects','agents'].includes(resource),'Unknown page.',404);
  if(resource==='notes' && method==='GET' && key)
    return check(await row('SELECT * FROM notes WHERE id=?',key),'Note not found.',404);
  if(method==='DELETE' && key)
    return change(sql('DELETE FROM '+resource+' WHERE id=?',key),resource+'.removed',key);
  check((method==='POST' && !key) || (method==='PUT' && key),'Unknown operation.',404);
  const fields={};
  if (resource==='agents') {
    fields.name=str(b.name,1,60);
    fields.department=str(b.department,1,40);
    fields.instructions=str(b.instructions,10,4000);
  } else if (resource==='notes'){
    fields.title=str(b.title,1,120); fields.body=str(b.body,1,100000); fields.updated=iso();
  } else {
    fields.name=str(b.name,1,100); fields.description=str(b.description||'',0,4000);
    fields.url=str(b.url||'',0,500);
    if (fields.url){
      check(URL.canParse(fields.url),'Use an HTTPS URL.');
      const u=new URL(fields.url);
      check(u.protocol==='https:' && !u.username && !u.password,'Use an HTTPS URL without embedded credentials.');
      fields.url=u.href;
    }
  }
  const uid=key||id();
  const values=Object.values(fields), names=Object.keys(fields);
  const stmt=key?
    sql(`UPDATE ${resource} SET ${names.map(n=>n+'=?').join(',')} WHERE id=?`,...values,uid):
    sql(`INSERT INTO ${resource}(${names.join(',')},id) VALUES(?,?,?,?)`,...values,uid);
  await change(stmt,resource+(key?'.updated':'.added'),fields.title||fields.name);
  return {id:uid};
}
