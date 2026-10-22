import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:https';
import {request} from 'node:http';
import {chromium} from 'playwright';
import {createStudio} from '../src/server.js';

// A real local HTTPS reverse proxy with synthetic state; no external tunnel or AI call.
const directory=await mkdtemp(join(tmpdir(),'studio-access-browser-'));
const output=resolve('qa/artifacts/access');await mkdir(output,{recursive:true});
const results=[],errors=[];let studio,browser,proxy;
const run=async(name,action)=>{await action();results.push({name,status:'passed'});console.log('PASS '+name);};
const password='Synthetic browser test passphrase',replacement='Replacement browser test passphrase';
try{
 await promisify(execFile)('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(directory,'key.pem'),'-out',join(directory,'cert.pem'),'-days','1','-subj','/CN=localhost']);
 proxy=createServer({key:await readFile(join(directory,'key.pem')),cert:await readFile(join(directory,'cert.pem'))},(incoming,outgoing)=>{
  const upstream=request(studio.url+incoming.url,{method:incoming.method,headers:{...incoming.headers,'x-forwarded-proto':'https'}},response=>{outgoing.writeHead(response.statusCode,response.headers);response.pipe(outgoing);});
  upstream.on('error',()=>{outgoing.writeHead(502);outgoing.end();});incoming.pipe(upstream);
 });
 await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));const origin='https://127.0.0.1:'+proxy.address().port;
 const options={directory:join(directory,'library'),port:0,externalOrigin:origin,accessDirectory:join(directory,'access'),store:{read:async()=>null}};
 studio=await createStudio(options);const moon=studio.library.list().find(g=>g.visual==='moon-phases');
 browser=await chromium.launch({headless:true,args:['--disable-gpu']});const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:375,height:812},hasTouch:true,isMobile:true});const page=await context.newPage();page.setDefaultTimeout(8000);page.on('pageerror',e=>errors.push(e.message));
 const screenshot=async name=>{await page.evaluate(()=>document.fonts.ready);const cdp=await context.newCDPSession(page);const {data}=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true});await writeFile(join(output,name+'.png'),Buffer.from(data,'base64'));await cdp.detach();};
 const status=path=>page.evaluate(async path=>(await fetch(path)).status,path);
 await run('anonymous HTTPS API, assets and exports deny access before owner setup',async()=>{
  await page.goto(origin+'/#/guide/'+moon.id);await page.getByRole('button',{name:'Pair this browser',exact:true}).waitFor();assert.equal(await page.locator('.guide-card').count(),0);
  for(const path of ['/api/guides','/api/bootstrap','/api/connection',`/api/guides/${moon.id}/export`,`/api/guides/${moon.id}/assets/example`])assert.equal(await status(path),401);
 });
 await run('phone pairing requires server approval before passphrase creation',async()=>{
  await page.getByRole('button',{name:'Pair this browser',exact:true}).click();const code=await page.getByLabel('Browser pairing code').innerText();assert.match(code,/^\d{8}$/);await screenshot('pairing-mobile');
  assert.equal(await page.evaluate(async password=>(await fetch('/api/access/setup',{method:'POST',headers:{'content-type':'application/json','x-studio-request':'1'},body:JSON.stringify({passphrase:password})})).status,password),403);
  studio.access.approve(code);await page.getByLabel('Choose a passphrase',{exact:true}).waitFor();await page.getByLabel('Choose a passphrase',{exact:true}).fill(password);await page.getByLabel('Confirm passphrase',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Create passphrase & enter',exact:true}).click();await page.locator('.lesson-heading h1').waitFor();assert.match(page.url(),/#\/guide\//);
 });
 await run('secure cookies last 30 days and authenticated library survives an app restart',async()=>{
  const cookie=(await context.cookies()).find(c=>c.name==='__Host-studio_session');assert.equal(cookie.secure,true);assert.equal(cookie.httpOnly,true);assert.equal(cookie.sameSite,'Strict');assert.ok(cookie.expires>Date.now()/1000+29*86400);assert.equal(await page.evaluate(()=>document.cookie.includes('studio_session')),false);
  await studio.close();studio=await createStudio(options);await page.reload();await page.locator('.lesson-heading h1').waitFor();assert.equal(await status('/api/guides'),200);
 });
 await run('password replacement revokes other browsers and keeps this browser signed in',async()=>{
  const other=await browser.newContext({ignoreHTTPSErrors:true});try{
   await other.request.post(origin+'/api/access/login',{headers:{origin,'x-studio-request':'1'},data:{passphrase:password}});assert.equal((await other.request.get(origin+'/api/guides')).status(),200);
   await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'Change passphrase',exact:true}).click();await page.getByLabel('Current passphrase',{exact:true}).fill(password);await page.getByLabel('New passphrase',{exact:true}).fill(replacement);await page.getByLabel('Confirm new passphrase',{exact:true}).fill(replacement);await page.getByRole('button',{name:'Save passphrase',exact:true}).click();await page.getByRole('status').filter({hasText:'Passphrase updated.'}).waitFor();assert.equal((await other.request.get(origin+'/api/guides')).status(),401);assert.equal(await status('/api/guides'),200);
  }finally{await other.close();}
 });
 await run('browser sign-out restores private-route denial and keeps the guide location',async()=>{
  await page.getByRole('button',{name:'Sign out of this browser',exact:true}).click();await page.getByLabel('Your passphrase',{exact:true}).waitFor();assert.match(page.url(),/#\/guide\//);assert.equal(await status('/api/guides'),401);await screenshot('login-mobile');
 });
 await run('320px login supports password managers, mismatch feedback and successful return',async()=>{
  await page.setViewportSize({width:320,height:568});assert.equal(await page.getByLabel('Your passphrase',{exact:true}).getAttribute('autocomplete'),'current-password');await page.getByLabel('Your passphrase',{exact:true}).fill('A wrong synthetic passphrase');await page.getByRole('button',{name:'Unlock Learning Studio',exact:true}).click();await page.getByText('The passphrase did not match. Try again.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);await screenshot('login-320-error');
  await page.getByLabel('Your passphrase',{exact:true}).fill(replacement);await page.getByRole('button',{name:'Unlock Learning Studio',exact:true}).click();await page.locator('.lesson-heading h1').waitFor();assert.equal(await status('/api/guides'),200);
 });
 assert.deepEqual(errors,[]);await writeFile(join(output,'results.json'),JSON.stringify({scope:'Synthetic local HTTPS reverse proxy; no public delivery or real owner credentials',results,errors},null,2));console.log(JSON.stringify({passed:results.length,errors}));
}finally{await browser?.close();await studio?.close();if(proxy){proxy.closeAllConnections();await new Promise(resolve=>proxy.close(resolve));}await rm(directory,{recursive:true,force:true});}
