import {convertV4MiniflareOptions,Miniflare,Log,LogLevel} from 'miniflare';
import {readFileSync} from 'node:fs';
import {seed as createSeed} from '../scripts/wrangler.mjs';
import {totp} from '../src/auth.js';
import {hash,secret,now} from '../src/core.js';

export async function create() {
  const password=secret(), seed=createSeed();
  const mf=new Miniflare(convertV4MiniflareOptions({modules:['worker','core','devices','auth','tasks','ledger','workspace'].map(n=>({type:'ESModule',path:'src/'+n+'.js'})),
    compatibilityDate:'2026-11-01',d1Databases:['DB'],
    bindings:{OWNER_HASH:await hash(password),OTP_SEED:seed},
    log:new Log(LogLevel.ERROR),
    serviceBindings:{ASSETS:async req=>new Response('test asset')}}));
  const db=await mf.getD1Database('DB');
  const statements=readFileSync('schema.sql','utf8').replace(/^--.*$/gm,'').split(';').map(x=>x.trim()).filter(Boolean);
  await db.batch(statements.map(q=>db.prepare(q)));
  let cookie='';
  async function request(path,method='GET',data,token='',expected=200,custom={}) {
    const headers={};
    if(token)headers.Authorization='Bearer '+token;
    else {headers['X-Nexus-Client']='web'; headers.Cookie=cookie;}
    const init={method,headers};
    if(method!=='GET'){headers['Content-Type']='application/json';init.body=JSON.stringify(data||{});}
    Object.assign(headers,custom);
    const response=await mf.dispatchFetch('https://nx.test/api/'+path,init);
    const json=response.headers.get('Content-Type')?.includes('application/json');
    const result=json?await response.json():await response.text();
    if(response.status!==expected)throw Error(path+' HTTP '+response.status+' expected '+expected+' '+(result.detail||''));
    if(response.headers.has('Set-Cookie'))cookie=response.headers.get('Set-Cookie').split(';')[0];
    return result;
  }
  async function login(){
    const code=await totp(seed,Math.floor(now()/30));
    await request('login','POST',{password,code});
    return {password,code};
  }
  return {mf,db,request,login,dispose:()=>mf.dispose()};
}
export const heartbeat={os:'Test',cpu:15,ram:50,battery:null,charging:true,disk:30,ready:true,models:['qwen3.5:4b'],
  gpu:'Test GPU',vram:6144,free:5000,engine:'ollama'};
export const task={mode:'ai',title:'Review layout',prompt:'Check the mobile navigation.',agent_ids:['engineering','quality']};
