import {check, encode, hash, now, secret, respond} from './core.js';

const COOKIE = '__Host-nexus';
const cookie = (value,ttl) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${ttl}`;
const denied = 'Sign in again.';
const badLogin = 'Check the password and the current 6-digit code. A code can be used only once.';
const getToken = r => (r.headers.get('Cookie')||'').split(/;\s*/).find(t => t.startsWith(COOKIE+'='))?.split('=')[1] || '';

export async function totp(seed, tick) {
  let bits = 0, value = 0;
  const bytes = [];
  for (const letter of seed) {
    value = (value << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter);
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((value >>> bits) & 255); }
  }
  const key = await crypto.subtle.importKey('raw',new Uint8Array(bytes),{name:'HMAC',hash:'SHA-1'},false,['sign']);
  const buffer = new ArrayBuffer(8);
  new DataView(buffer).setBigUint64(0, BigInt(tick));
  const mac = new DataView(await crypto.subtle.sign('HMAC',key,buffer));
  return String((mac.getUint32(mac.getUint8(19) & 15) & 0x7fffffff) % 1000000).padStart(6,'0');
}
export async function owner(req,env,store,path,method,body) {
  check(/^[0-9a-f]{64}$/.test(env.OWNER_HASH || '') && /^[A-Z2-7]{32}$/.test(env.OTP_SEED || ''),
    'Owner login has not been configured.', 503);
  const ownerId = await hash(env.OWNER_HASH+env.OTP_SEED);
  const {row,run,sql,db,audit} = store;
  if (method==='POST' && path==='login') {
    const throttle = (await hash((req.headers.get('CF-Connecting-IP')||'local')+ownerId)).slice(0,32);
    const t = now();
    const attempt = await row(`INSERT INTO attempts(key,until_ts,count) VALUES(?,?,1)
      ON CONFLICT(key) DO UPDATE SET count=CASE WHEN until_ts<=? THEN 1 ELSE count+1 END,
      until_ts=CASE WHEN until_ts<=? THEN excluded.until_ts ELSE until_ts END
      WHERE count<8 OR until_ts<=? RETURNING count`,throttle,t+300,t,t,t);
    check(attempt,'Too many attempts. Try again in 5 minutes.',429);
    check(typeof body.password==='string' && body.password.length<=128 &&
      (await hash(body.password))===env.OWNER_HASH && /^\d{6}$/.test(body.code),badLogin,401);
    const tick=Math.floor(t/30);
    const counters=[tick,tick-1,tick+1];
    const codes=await Promise.all(counters.map(c=>totp(env.OTP_SEED,c)));
    const found=codes.indexOf(body.code);
    check(found>=0,badLogin,401);
    const updated=await run(`INSERT INTO otp(owner,counter) VALUES(?,?)
      ON CONFLICT(owner) DO UPDATE SET counter=excluded.counter WHERE otp.counter<excluded.counter`,ownerId,counters[found]);
    check(updated,badLogin,401);
    const key=secret();
    await db.batch([sql('DELETE FROM attempts WHERE key=?',throttle),
      sql('INSERT INTO sessions(token,expires,owner) VALUES(?,?,?)',await hash(key),t+43200,ownerId),audit('session.login','Owner')]);
    return respond({ok:true},{'Set-Cookie':cookie(key,43200)});
  }
  const key=getToken(req);
  check(/^[a-f0-9]{64}$/.test(key),denied,401);
  const mark=await hash(key);
  check(await row('SELECT 1 FROM sessions WHERE token=? AND expires>? AND owner=?',mark,now(),ownerId),denied,401);
  if (method==='POST' && path==='logout') {
    await run('DELETE FROM sessions WHERE token=?',mark);
    return respond({ok:true},{'Set-Cookie':cookie('',0)});
  }
}
