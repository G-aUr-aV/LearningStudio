import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Access} from '../src/app/access.js';
import {createStudio} from '../src/server.js';
const password='Synthetic test only passphrase';
const request=(cookie='')=>({headers:{cookie},socket:{remoteAddress:'synthetic'}});
function response(){return {cookies:null,setHeader(name,value){if(name==='set-cookie')this.cookies=value;else assert.equal(name,'clear-site-data');}};}
const session=res=>res.cookies[0].split(';')[0];
async function fixture(t){const directory=await mkdtemp(join(tmpdir(),'studio-access-'));const access=await Access.open(directory);t.after(async()=>{try{access.close();}catch{}await rm(directory,{recursive:true,force:true});});return {access,directory};}
async function enroll(access){const res=response(),pair=access.pair(request(),res),req=request(res.cookies.split(';')[0]);access.approve(pair.code);await access.setup(req,res,password);return {req:request(session(res)),res,pair};}

test('only the approved browser can create the sole owner; cookies are secure and state has no plaintext secrets',async t=>{
  const {access,directory}=await fixture(t),res=response();const a=access.pair(request(),res),req=request(res.cookies.split(';')[0]);
  const pairingSecret = req.headers.cookie.split('=')[1];
  const digest = value => createHash('sha256').update(value).digest('hex');
  assert.equal(access.db.prepare('SELECT hash FROM pairings').get().hash, digest(pairingSecret));
  await assert.rejects(access.setup(req,response(),password),{code:'access_pair_required'});
  assert.throws(()=>access.approve('00000000'));
  access.approve(a.code);await assert.rejects(access.setup(request(),response(),password),{code:'access_pair_required'});
  await assert.rejects(access.setup(req,response(),'short'),{code:'passphrase_invalid'});
  await access.setup(req,res,password);assert.equal(access.authenticated(request(session(res))),true);
  assert.match(res.cookies[0],/HttpOnly; Secure; SameSite=Strict; Max-Age=2592000/);
  assert.equal(access.pairing(req).status,'expired');assert.throws(()=>access.pair(request(),response()),{code:'access_setup_closed'});
  await assert.rejects(access.setup(req,response(),password),{code:'access_setup_closed'});
  assert.equal((await lstat(join(directory,'access.sqlite'))).mode&0o077,0);
  const bytes=await readFile(join(directory,'access.sqlite'));assert.equal(bytes.includes(Buffer.from(password)),false);
  const sessionSecret = session(res).split('=')[1];
  assert.equal(access.db.prepare('SELECT hash FROM sessions').get().hash, digest(sessionSecret));
});

test('sessions survive restart, expire, revoke on logout and rotate with a changed passphrase',async t=>{
  const {access,directory}=await fixture(t);const first=await enroll(access);access.close();
  const next=await Access.open(directory);t.after(()=>next.close());assert.equal(next.authenticated(first.req),true);
  const second=response();await next.login(request(),second,password);const oldReq=request(session(second));
  await assert.rejects(next.login(request(),response(),'wrong'),{code:'access_invalid'});
  await next.change(first.req,first.res,password,'Replacement synthetic passphrase');assert.equal(next.authenticated(oldReq),false);assert.equal(next.authenticated(first.req),false);
  const newReq=request(session(first.res));assert.equal(next.authenticated(newReq),true);
  await assert.rejects(next.login(request(),response(),password),{code:'access_invalid'});
  next.logout(newReq,response());assert.equal(next.authenticated(newReq),false);
  const later=response();await next.login(request(),later,'Replacement synthetic passphrase');next.db.prepare('UPDATE sessions SET expires=0').run();assert.equal(next.authenticated(request(session(later))),false);
});

test('pairing approval is bound, expires and rate limits requests and password guessing',async t=>{
  const {access}=await fixture(t);const a=response(),b=response();const first=access.pair(request(),a),second=access.pair(request(),b);access.approve(first.code);access.approve(second.code);
  await assert.rejects(access.setup(request(a.cookies.split(';')[0]),response(),password),{code:'access_pair_required'});
  access.db.prepare('UPDATE pairings SET expires=0').run();assert.equal(access.pairing(request(b.cookies.split(';')[0])).status,'expired');assert.throws(()=>access.approve(second.code));
  access.limit('fixture','one',1);assert.throws(()=>access.limit('fixture','one',1),{code:'access_rate_limit'});
  await enroll(access);for(let i=0;i<8;i++)await assert.rejects(access.login(request(),response(),'wrong'),{code:'access_invalid'});
  await assert.rejects(access.login(request(),response(),password),{code:'access_rate_limit'});
});

test('all private HTTP routes require login; setup, login, writes and logout enforce origin protection',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'studio-access-http-'));
  const studio=await createStudio({directory,port:0,requireLogin:true,accessDirectory:join(directory,'access'),store:{read:async()=>null}});
  t.after(async()=>{await studio.close();await rm(directory,{recursive:true,force:true});});
  const http=async(path,method='GET',data,headers={})=>fetch(studio.url+path,{method,headers:{origin:studio.url,'x-studio-request':'1','content-type':'application/json',...headers},body:data===undefined?undefined:JSON.stringify(data)});
  for(const path of ['/api/guides','/api/bootstrap','/api/connection','/api/drafts/unknown','/api/guides/unknown/export','/api/guides/unknown/assets/id','/downloads/learning-studio-connect.mjs'])assert.equal((await http(path)).status,401,path);
  assert.equal((await http('/api/access')).status,200);assert.equal((await http('/readyz')).status,200);
  assert.equal((await http('/api/access/pair','POST',{}, {origin:'https://attacker.example'})).status,403);
  const paired=await http('/api/access/pair','POST',{}),pair=await paired.json(),cookie=paired.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await http('/api/access/setup','POST',{passphrase:password},{cookie})).status,403);
  studio.access.approve(pair.code);const setup=await http('/api/access/setup','POST',{passphrase:password},{cookie});assert.equal(setup.status,200);
  const authenticated=setup.headers.getSetCookie()[0].split(';')[0];assert.equal((await http('/api/guides','GET',undefined,{cookie:authenticated})).status,200);
  const guide=studio.library.list().map(g=>studio.library.get(g.id)).find(g=>g.document.assets.length);const asset=await http(`/api/guides/${guide.id}/assets/${guide.document.assets[0].id}`,'GET',undefined,{cookie:authenticated});assert.equal(asset.status,200);assert.equal(asset.headers.get('cache-control'),'private,no-store');
  assert.equal((await http('/api/access/logout','POST',{}, {cookie:authenticated,origin:'https://attacker.example'})).status,403);
  assert.equal((await http('/api/access/logout','POST',{}, {cookie:authenticated})).status,200);
  assert.equal((await http('/api/guides','GET',undefined,{cookie:authenticated})).status,401);
});


test('an operator reset racing password verification cannot issue a surviving session',async t=>{
  const {access}=await fixture(t);await enroll(access);
  const pending=access.login(request(),response(),password);
  access.db.exec('DELETE FROM owner; DELETE FROM sessions; DELETE FROM pairings;');
  await assert.rejects(pending,{code:'access_invalid'});
  assert.equal(access.db.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
});
