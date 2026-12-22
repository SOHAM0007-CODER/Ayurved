import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { database } from './db.mjs';

const scrypt = promisify(scryptCallback);
const digest = value => createHash('sha256').update(value).digest('hex');
const fail = (message, status=400) => { throw Object.assign(new Error(message), {status}); };
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const configured = role => (process.env[role.toUpperCase()+'_EMAILS'] || '').split(',').map(email=>email.trim().toLowerCase()).filter(Boolean);
export function reservedRole(email) {
  if (configured('admin').includes(email)) return 'admin';
  if (configured('doctor').includes(email)) return 'doctor';
  return 'patient';
}
export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64, {N:32768,r:8,p:1,maxmem:64*1024*1024});
  return salt+':'+key.toString('hex');
}
async function verifyPassword(password, hash) {
  const [salt,key] = (hash || '00000000000000000000000000000000:'+ '0'.repeat(128)).split(':');
  const actual = await scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});
  return timingSafeEqual(actual,Buffer.from(key,'hex'));
}
function secureEqual(a,b) { return timingSafeEqual(Buffer.from(digest(a)),Buffer.from(digest(b))); }
function credentials(body) {
  const email = typeof body.email==='string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password==='string' ? body.password : '';
  if (!emailPattern.test(email)||email.length>254||password.length<12||password.length>128) fail('Enter a valid email and a password of 12–128 characters.');
  return {email,password};
}
async function rateLimit(key, maximum) {
  const sql = `INSERT INTO swasthyam.auth_limits(key,attempts,expires_at) VALUES ($1,1,now()+interval '15 minutes')
    ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN auth_limits.expires_at<=now() THEN 1 ELSE auth_limits.attempts+1 END,
    expires_at=CASE WHEN auth_limits.expires_at<=now() THEN now()+interval '15 minutes' ELSE auth_limits.expires_at END RETURNING attempts`;
  const {rows:[row]}=await database().query(sql,[digest(key)]);
  if(row.attempts>maximum) fail('Too many attempts. Try again in 15 minutes.',429);
}
function effectiveRole(account) {
  return account.role === reservedRole(account.email) ? account.role : 'patient';
}
const safeAccount = row => ({id:row.id,email:row.email,role:effectiveRole(row)});
const cookieName = process.env.VERCEL || process.env.NODE_ENV==='production' ? '__Host-swasthyam' : 'swasthyam';
function cookie(token,age) {
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${cookieName.startsWith('__Host-')?'; Secure':''}`;
}
function requestToken(req) {
  const value = (req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1)||'';
  return /^[a-f0-9]{64}$/.test(value)?value:null;
}
export async function authenticate(req) {
  const token=requestToken(req);
  if(!token)return null;
  const {rows:[account]}=await database().query('SELECT a.id,a.email,a.role FROM swasthyam.sessions s JOIN swasthyam.accounts a ON a.id=s.account_id WHERE s.token_hash=$1 AND s.expires_at>now()', [digest(token)]);
  return account?safeAccount(account):null;
}
async function session(account,res,req) {
  const previous=requestToken(req);
  if(previous)await database().query('DELETE FROM swasthyam.sessions WHERE token_hash=$1',[digest(previous)]);
  const token=randomBytes(32).toString('hex');
  await database().query("INSERT INTO swasthyam.sessions(token_hash,account_id,expires_at) VALUES ($1,$2,now()+interval '12 hours')",[digest(token),account.id]);
  res.setHeader('Set-Cookie',cookie(token,43200));
  return safeAccount(account);
}
export async function authAction(action,body,req,res) {
  if(action==='logout'){
    const token=requestToken(req);
    if(token)await database().query('DELETE FROM swasthyam.sessions WHERE token_hash=$1',[digest(token)]);
    res.setHeader('Set-Cookie',cookie('',0));
    return null;
  }
  const {email,password}=credentials(body);
  const ip=process.env.VERCEL?String(req.headers['x-vercel-forwarded-for']||req.headers['x-forwarded-for']||'').split(',')[0]:req.socket.remoteAddress;
  await rateLimit('ip:'+ip,80);
  await rateLimit('email:'+email,12);
  if(action==='login'){
    const {rows:[row]}=await database().query('SELECT * FROM swasthyam.accounts WHERE email=$1',[email]);
    if(!await verifyPassword(password,row?.password_hash)||!row)fail('Email or password is incorrect.',401);
    return session(row,res,req);
  }
  let role='patient';
  if(action==='activate'){
    role=reservedRole(email);
    const expected=process.env[role.toUpperCase()+'_ACTIVATION_TOKEN']||'';
    if(role==='patient'||expected.length<24||typeof body.invitation!=='string'||!secureEqual(body.invitation,expected))fail('Staff invitation is invalid.',403);
  }else if(action==='register'){
    if(reservedRole(email)!=='patient')fail('This email is reserved for staff activation.',403);
  }else fail('Unknown authentication action.',404);
  const id=randomUUID(), passwordHash=await hashPassword(password);
  const result=await database().query('INSERT INTO swasthyam.accounts(id,email,password_hash,role) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id,email,role',[id,email,passwordHash,role]);
  if(!result.rowCount)fail('Account already exists. Sign in instead.',409);
  return session(result.rows[0],res,req);
}
