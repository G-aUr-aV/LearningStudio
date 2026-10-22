import {DatabaseSync} from 'node:sqlite';
import {randomBytes,randomInt,createHash,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {join} from 'node:path';
import {lstat,open} from 'node:fs/promises';
import {preparePrivateDirectory} from '../store.js';
import {AppError} from './errors.js';

const derive=promisify(scrypt);
const digest=value=>createHash('sha256').update(value).digest('hex');
const key=(phrase,salt)=>derive(phrase,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});
const sessionAge=30*86400000,pairAge=10*60000;
const sessionCookie='__Host-studio_session',pairCookie='__Host-studio_pair';
const cookie=(name,value,seconds)=>`${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}`;
const token=()=>randomBytes(32).toString('base64url');
function cookies(request){const result=Object.create(null);for(const part of (request.headers.cookie??'').split(';')){const [name,...value]=part.trim().split('=');if(Object.hasOwn(result,name))return {};result[name]=value.join('=');}return result;}
function phrase(value){if(typeof value!=='string'||value.length<14||value.length>256)throw new AppError('passphrase_invalid');return value;}

export class Access {
  static async open(directory){
    await preparePrivateDirectory(directory);const filename=join(directory,'access.sqlite');
    try{const handle=await open(filename,'wx',0o600);await handle.close();}catch(error){if(error.code!=='EEXIST')throw error;}
    const info=await lstat(filename);
    if(!info.isFile()||info.isSymbolicLink()||(process.platform!=='win32'&&((info.mode&0o077)||info.uid!==process.getuid())))throw new Error('Access state must be an owner-only ordinary file.');
    return new Access(filename);
  }
  constructor(filename){
    this.db=new DatabaseSync(filename);this.limits=new Map();this.hashBusy=false;
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS owner (id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL, hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS pairings (hash TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL, approved INTEGER NOT NULL DEFAULT 0);`);
  }
  close(){this.db.close();}
  configured(){return Boolean(this.db.prepare('SELECT id FROM owner WHERE id=1').get());}
  clean(){const now=Date.now();this.db.prepare('DELETE FROM sessions WHERE expires<=?').run(now);this.db.prepare('DELETE FROM pairings WHERE expires<=?').run(now);}
  limit(kind,identity,max,window=15*60000){
    const now=Date.now();for(const [name,value] of this.limits)if(value.until<=now)this.limits.delete(name);
    const name=kind+':'+identity;const entry=this.limits.get(name)??{count:0,until:now+window};
    if(entry.count>=max)throw new AppError('access_rate_limit',429);
    entry.count++;this.limits.set(name,entry);
  }
  identity(request){const value=request.headers['cf-connecting-ip'];return typeof value==='string'&&value.length<80?value:request.socket.remoteAddress;}
  authenticated(request){const value=cookies(request)[sessionCookie];if(!/^[A-Za-z0-9_-]{43}$/.test(value??''))return false;return Boolean(this.db.prepare('SELECT hash FROM sessions WHERE hash=? AND expires>?').get(digest(value),Date.now()));}
  status(request){return {required:true,configured:this.configured(),authenticated:this.authenticated(request)};}
  pair(request,response){
    if(this.configured())throw new AppError('access_setup_closed',409);
    this.clean();this.limit('pair-global','all',30);this.limit('pair',this.identity(request),5);
    if(this.db.prepare('SELECT count(*) AS n FROM pairings').get().n>=30)throw new AppError('access_rate_limit',429);
    const previous=cookies(request)[pairCookie];if(previous)this.db.prepare('DELETE FROM pairings WHERE hash=?').run(digest(previous));
    const secret=token();let code;do{code=String(randomInt(10000000,100000000));}while(this.db.prepare('SELECT hash FROM pairings WHERE code=?').get(code));
    const expiresAt=Date.now()+pairAge;this.db.prepare('INSERT INTO pairings(hash,code,expires) VALUES(?,?,?)').run(digest(secret),code,expiresAt);
    response.setHeader('set-cookie',cookie(pairCookie,secret,pairAge/1000));return {code,expiresAt,status:'pending'};
  }
  pairing(request){const value=cookies(request)[pairCookie];const row=value&&this.db.prepare('SELECT code,expires,approved FROM pairings WHERE hash=? AND expires>?').get(digest(value),Date.now());if(!row)return {status:'expired'};return {code:row.code,expiresAt:row.expires,status:row.approved?'approved':'pending'};}
  approve(code){
    if(this.configured())throw new Error('An owner passphrase already exists.');
    if(!/^\d{8}$/.test(code))throw new Error('Enter the eight-digit code shown on the owner’s browser.');
    this.db.exec('BEGIN IMMEDIATE');try{
      const row=this.db.prepare('SELECT hash FROM pairings WHERE code=? AND expires>?').get(code,Date.now());if(!row)throw new Error('This pairing code is absent or expired.');
      this.db.prepare('UPDATE pairings SET approved=0').run();this.db.prepare('UPDATE pairings SET approved=1 WHERE hash=?').run(row.hash);this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  issue(response){
    this.clean();if(this.db.prepare('SELECT count(*) AS n FROM sessions').get().n>=100)this.db.prepare('DELETE FROM sessions WHERE hash IN (SELECT hash FROM sessions ORDER BY expires LIMIT 1)').run();
    const secret=token();this.db.prepare('INSERT INTO sessions(hash,expires) VALUES(?,?)').run(digest(secret),Date.now()+sessionAge);
    response.setHeader('set-cookie',[cookie(sessionCookie,secret,sessionAge/1000),cookie(pairCookie,'',0)]);
    return {required:true,configured:true,authenticated:true};
  }
  async hashing(action){if(this.hashBusy)throw new AppError('access_rate_limit',429);this.hashBusy=true;try{return await action();}finally{this.hashBusy=false;}}
  async setup(request,response,password){
    phrase(password);return this.hashing(async()=>{
      const pairing=cookies(request)[pairCookie];if(this.configured())throw new AppError('access_setup_closed',409);
      const check=()=>pairing&&this.db.prepare('SELECT hash FROM pairings WHERE hash=? AND approved=1 AND expires>?').get(digest(pairing),Date.now());
      if(!check())throw new AppError('access_pair_required',403);
      const salt=randomBytes(24).toString('hex'),hash=(await key(password,salt)).toString('hex');
      this.db.exec('BEGIN IMMEDIATE');try{
        if(this.configured()||!check())throw new AppError('access_pair_required',403);
        this.db.prepare('INSERT INTO owner(id,salt,hash) VALUES(1,?,?)').run(salt,hash);this.db.exec('DELETE FROM pairings');
        const result=this.issue(response);this.db.exec('COMMIT');return result;
      }catch(error){this.db.exec('ROLLBACK');throw error;}
    });
  }
  async verify(password){const owner=this.db.prepare('SELECT salt,hash FROM owner WHERE id=1').get();if(typeof password!=='string'||password.length>256||!owner)throw new AppError('access_invalid',401);if(!timingSafeEqual(await key(password,owner.salt),Buffer.from(owner.hash,'hex')))throw new AppError('access_invalid',401);return owner;}
  async login(request,response,password){
    this.limit('login-global','all',60);this.limit('login',this.identity(request),8);
    return this.hashing(async()=>{const verified=await this.verify(password);this.db.exec('BEGIN IMMEDIATE');try{if(this.db.prepare('SELECT hash FROM owner WHERE id=1').get()?.hash!==verified.hash)throw new AppError('access_invalid',401);this.limits.delete('login:'+this.identity(request));const result=this.issue(response);this.db.exec('COMMIT');return result;}catch(error){this.db.exec('ROLLBACK');throw error;}});
  }
  logout(request,response){response.setHeader('clear-site-data','"cache"');const value=cookies(request)[sessionCookie];if(value)this.db.prepare('DELETE FROM sessions WHERE hash=?').run(digest(value));response.setHeader('set-cookie',cookie(sessionCookie,'',0));return {authenticated:false};}
  async change(request,response,current,password){
    if(!this.authenticated(request))throw new AppError('access_required',401);phrase(password);
    this.limit('change',this.identity(request),8);
    return this.hashing(async()=>{const verified=await this.verify(current);const salt=randomBytes(24).toString('hex'),hash=(await key(password,salt)).toString('hex');
      this.db.exec('BEGIN IMMEDIATE');try{if(this.db.prepare('SELECT hash FROM owner WHERE id=1').get()?.hash!==verified.hash)throw new AppError('access_invalid',401);this.db.prepare('UPDATE owner SET salt=?,hash=? WHERE id=1').run(salt,hash);this.db.exec('DELETE FROM sessions');const result=this.issue(response);this.db.exec('COMMIT');return result;}catch(error){this.db.exec('ROLLBACK');throw error;}
    });
  }
}
