import {check,id,iso,str,file,oneOf} from './core.js';

function date(value){
  check(typeof value==='string' && /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0,10)===value,'Invalid journal date.');
  return value;
}
function cents(v='0'){
  check(typeof v==='string' && /^\d{1,12}(\.\d{1,2})?$/.test(v),'Use positive amounts with up to two decimals.');
  const [whole,part='']=v.split('.');
  return Number(whole)*100+Number(part.padEnd(2,'0'));
}
const quote=value=>{
  let s=String(value);
  if(/^\s*[+=@-]/.test(s))s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
};
export async function books(s,method,resource,key,op,b){
  const {sql,row,db,audit}=s;
  if(resource==='ledger' && method==='GET' && key==='export'){
    const csv=await s.all(`SELECT j.id,j.day,j.memo,a.code,a.name,l.debit,l.credit,coalesce(j.reverses,'') ref
      FROM journal j JOIN lines l ON j.id=l.entry_id JOIN accounts a ON a.id=l.account_id ORDER BY j.day,j.created,j.id,a.code`);
    return file('entry_id,date,memo,account_code,account_name,debit,credit,reverses\r\n'+csv.map(r=>
      [r.id,r.day,r.memo,r.code,r.name,(r.debit/100).toFixed(2),(r.credit/100).toFixed(2),r.ref].map(quote).join(',')).join('\r\n'),
    'nexus-journal.csv','text/csv');
  }
  if (resource==='ledger' && method==='GET'){
    const [accounts,records,details]=(await db.batch([
      sql(`SELECT a.*,COALESCE(sum(l.debit),0) debit,COALESCE(sum(l.credit),0) credit FROM accounts a
        LEFT JOIN lines l ON l.account_id=a.id GROUP BY a.id ORDER BY a.code`),
      sql(`SELECT j.*,EXISTS(SELECT 1 FROM journal x WHERE x.reverses=j.id) reversed FROM journal j
        ORDER BY day DESC,created DESC,id DESC LIMIT 100`),
      sql(`SELECT l.*,a.name,a.code FROM lines l JOIN accounts a ON a.id=l.account_id
        WHERE entry_id IN (SELECT id FROM journal ORDER BY day DESC,created DESC,id DESC LIMIT 100) ORDER BY a.code`)
    ])).map(q=>q.results);
    const map=new Map(records.map(e=>[e.id,{...e,lines:[]}]));
    for(const line of details)map.get(line.entry_id)?.lines.push(line);
    const sum=key=>accounts.reduce((v,a)=>v+a[key],0);
    return {accounts,entries:[...map.values()],total_debit:sum('debit'),total_credit:sum('credit')};
  }
  check(method==='POST','Unknown journal operation.',404);
  const uid=id();
  if(resource==='accounts' && !key){
    check(/^[A-Za-z0-9-]{1,12}$/.test(str(b.code,1,12)),'Invalid account code');
    const kind=oneOf(b.kind,['asset','expense','liability','equity','income']);
    await db.batch([sql('INSERT INTO accounts(id,code,name,kind) VALUES(?,?,?,?)',uid,b.code,str(b.name,1,80),kind),audit('account.created',b.code)]);
    return {id:uid};
  }
  check(resource==='journal','Unknown journal operation.',404);
  const day=date(b.day);
  if(op==='reverse') {
    const entry=check(await row('SELECT day,memo,reverses FROM journal WHERE id=?',key),'Entry not found.',404);
    check(!entry.reverses && day>=entry.day,'Check reversal date and original posting.');
    await db.batch([sql('INSERT INTO journal VALUES(?,?,?,?,?)',uid,day,'Reversal — '+entry.memo,iso(),key),
      sql('INSERT INTO lines SELECT ?,account_id,credit,debit FROM lines WHERE entry_id=?',uid,key),
      audit('journal.reversal',uid)]);
    return {id:uid};
  }
  check(!key && Array.isArray(b.lines)&&b.lines.length>=2&&b.lines.length<=20,'Use 2–20 lines.');
  const seen=new Set();
  let balance=0;
  const writes=[sql('INSERT INTO journal VALUES(?,?,?,?,NULL)',uid,day,str(b.memo,1,300),iso())];
  for(const line of b.lines){
    const account=str(line?.account_id,1,32);
    check(!seen.has(account),'Use each account once.');
    seen.add(account);
    const dr=cents(line.debit),cr=cents(line.credit);
    check((dr>0)!==(cr>0),'Enter a debit or credit on every line.');
    balance+=dr-cr;
    writes.push(sql('INSERT INTO lines VALUES(?,?,?,?)',uid,account,dr,cr));
  }
  check(balance===0,'The journal must balance.');
  await db.batch([...writes,audit('journal.posted',uid)]);
  return {id:uid};
}
