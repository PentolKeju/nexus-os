import {spawnSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {randomBytes} from 'node:crypto';

export const root=fileURLToPath(new URL('../',import.meta.url));
export const config=resolve(root,'wrangler.owner.json');
export const read=path=>JSON.parse(readFileSync(path,'utf8'));
export const bound=()=>existsSync(config) && read(config).d1_databases?.some(d=>d.binding==='DB' &&
  /^[0-9a-f-]{36}$/i.test(d.database_id) && !d.database_id.startsWith('00000000-0000-4000-8000-'));
export function wrangler(...args){
  const entry=resolve(root,'node_modules/wrangler/bin/wrangler.js');
  if(!existsSync(entry))throw Error('Jalankan npm ci dahulu.');
  const result=spawnSync(process.execPath,[entry,...args],{cwd:root,stdio:'inherit',
    env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true'}});
  if(result.error || result.status!==0)throw Error('Wrangler gagal. Lihat pesan di atas sebelum mencoba lagi.');
}
export function seed(){
  const chars='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  return Array.from(randomBytes(32),b=>chars[b&31]).join('');
}
