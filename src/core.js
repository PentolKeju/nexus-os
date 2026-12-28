export const now = () => Math.floor(Date.now() / 1000);
export const iso = () => new Date().toISOString();
export const id = () => crypto.randomUUID().replaceAll('-', '');
export const secret = () => id() + id();
export const encode = s => new TextEncoder().encode(s);
export const hash = async s => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encode(s))),
  b => b.toString(16).padStart(2,'0')).join('');
export const respond = (body, headers={}) => Response.json(body, {headers});
export class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function check(value, message='Invalid request', status=400) {
  if (!value) throw new Problem(status, message);
  return value;
}
export function str(value, min, max, field='text') {
  check(typeof value === 'string' && value.trim().length >= min && value.length <= max && !value.includes('\0'),
    `Check ${field} (${min}–${max} characters).`);
  return value.trim();
}
export function number(value, min, max) {
  check(Number.isFinite(value) && value>=min && value<=max, 'Number outside the allowed range.');
  return value;
}
export function oneOf(value, choices) {
  check(choices.includes(value), 'Invalid selection.');
  return value;
}
export function storage(db) {
  const sql = (query,...args) => args.length ? db.prepare(query).bind(...args) : db.prepare(query);
  const row = (query,...args) => sql(query,...args).first();
  const all = async (query,...args) => (await sql(query,...args).all()).results;
  const run = async (query,...args) => (await sql(query,...args).run()).meta.changes;
  const audit = (event,detail) => sql('INSERT INTO audit(event,detail) VALUES(?,?)', event,String(detail).slice(0,120));
  async function change(stmt, event, detail) {
    const [result] = await db.batch([stmt,
      sql('INSERT INTO audit(event,detail) SELECT ?,? WHERE changes()>0',event,String(detail).slice(0,120))]);
    check(result.meta.changes, 'No change. Refresh and check this item.',409);
    return {ok:true};
  }
  return {db,sql,row,all,run,audit,change};
}
export const file = (body,name,type='text/plain')=>new Response(body,{headers:{
  'Content-Type':type+'; charset=utf-8','Content-Disposition':`attachment; filename="${name}"`
}});
