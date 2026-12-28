import {storage,Problem,respond,check,encode} from './core.js';
import {owner} from './auth.js';
import {manage,deviceApi} from './devices.js';
import {tasks,schedules,sweep} from './tasks.js';
import {books} from './ledger.js';
import {state,workspace,edit} from './workspace.js';

async function dispatch(req,env) {
  const url=new URL(req.url), path=url.pathname, method=req.method;
  if (path==='/health' && method==='GET') return respond({status:'ok'});
  if (!path.startsWith('/api/')) {
    check(['GET','HEAD'].includes(method),'Method not allowed.',405);
    // Serve only the generic sign-in shell and presentation assets.
    if(path==='/')return env.ASSETS.fetch(req);
    check(path.startsWith('/static/'),'Not found.',404);
    return env.ASSETS.fetch(req);
  }
  const route=path.slice(5);
  check(/^[a-z]+(?:\/[a-z0-9-]+){0,2}$/.test(route),'Unknown endpoint.',404);
  const [resource,key='',op='']=route.split('/');
  const s=storage(env.DB);
  let body={};
  if(method!=='GET'){
    check((req.headers.get('content-type')||'').split(';')[0]==='application/json','Expected JSON.',415);
    check(Number(req.headers.get('content-length')||0)<=410000,'Input too long.',413);
    if(resource!=='device'){
      check(req.headers.get('X-Nexus-Client')==='web','Invalid client.',403);
      const origin=req.headers.get('Origin');
      check(!origin || origin===url.origin,'Untrusted origin.',403);
    }
    const text=await req.text();
    check(encode(text).length<=410000,'Input too long.',413);
    try{body=JSON.parse(text)}catch{throw new Problem(400,'Invalid JSON.')}
    check(body && typeof body==='object' && !Array.isArray(body),'Expected an object.');
  }
  if(resource==='device' && method==='POST' && !op)return deviceApi(s,req,key,body);
  const authResponse=await owner(req,env,s,route,method,body);
  if(authResponse)return authResponse;
  if(method==='GET' && route==='state')return state(s);
  if(method==='GET' && route==='workspace')return workspace(s);
  if(resource==='devices' && !op)return manage(s,method,key,body);
  if(resource==='tasks')return tasks(s,method,key,op,body);
  if(resource==='schedules' && !op)return schedules(s,method,key,body);
  if(['ledger','accounts','journal'].includes(resource))return books(s,method,resource,key,op,body);
  return edit(s,method,resource,key,body);
}

export default {
  async fetch(req,env) {
    let result;
    try{
      const data=await dispatch(req,env);
      result=data instanceof Response?data:respond(data);
    }catch(error){
      const conflict=/constraint failed/i.test(error.message||'');
      const status=error instanceof Problem?error.status:conflict?409:503;
      const detail=error instanceof Problem?error.message:conflict?'Duplicate or invalid reference. Refresh before retrying.':
        'Workspace temporarily unavailable. Check the database, configuration or free quota.';
      result=Response.json({detail},{status});
    }
    const response=new Response(result.body,result);
    const h=response.headers;
    h.set('Cache-Control','no-store');
    h.set('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
    h.set('Referrer-Policy','no-referrer');
    h.set('X-Frame-Options','DENY');
    h.set('X-Content-Type-Options','nosniff');
    h.set('Permissions-Policy','camera=(),microphone=(),geolocation=()');
    return response;
  },
  async scheduled(event,env) {
    await sweep(storage(env.DB));
  }
};
