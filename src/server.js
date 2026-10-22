import { createServer } from 'node:http';
import { readFile,writeFile,mkdir,rm,stat } from 'node:fs/promises';
import { join,extname,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { Library } from './app/database.js';
import { Assets } from './app/assets.js';
import { seedSamples } from './app/samples.js';
import { ingest } from './app/ingestion.js';
import { inspectPackage,importPackage,exportPackage } from './app/packages.js';
import { Jobs } from './app/jobs.js';
import { assist } from './app/assist.js';
import { validatePlan } from './app/schema.js';
import { AppError,safeError } from './app/errors.js';
import { publicOrigin,originPolicy } from './app/origins.js';
import { Access } from './app/access.js';
import { ConnectionStore,preparePrivateDirectory } from './store.js';
import { AppGrantConnection,ManagedCodexConnection } from './app/connection.js';
import { THEMES,PANEL_MODES,idPattern } from '../shared/models.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.woff2':'font/woff2','.mjs':'text/javascript'};
async function body(request,max=1_500_000){const chunks=[];let size=0;for await(const chunk of request){size+=chunk.length;if(size>max)throw new AppError('request_too_large',413);chunks.push(chunk);}return Buffer.concat(chunks);}
async function jsonBody(request){if(request.headers['content-type']?.split(';')[0]!=='application/json')throw new AppError('invalid_request');try{return JSON.parse((await body(request)).toString('utf8'));}catch(error){if(error instanceof AppError)throw error;throw new AppError('invalid_request');}}
const safeName=name=>String(name).replace(/[\x00-\x1f\x7f/\\]/g,'').slice(0,180);

export async function createStudio({directory=process.env.STUDIO_DATA_DIR??join(homedir(),'.local','share','learning-studio'),port=Number(process.env.PORT??4325),seed=true,jobOptions={},store,connection,externalOrigin=process.env.STUDIO_PUBLIC_ORIGIN,requireLogin=Boolean(process.env.STUDIO_REQUIRE_LOGIN==='1'||externalOrigin),accessDirectory=process.env.STUDIO_ACCESS_DIR??join(homedir(),'.config','learning-studio','access')}={}){
  externalOrigin=publicOrigin(externalOrigin);
  if(externalOrigin&&!requireLogin)throw new Error('An HTTPS origin requires app authentication.');
  const access=requireLogin?await Access.open(accessDirectory):null;
  connection??=(store||process.env.STUDIO_AUTH_MODE==='app-grant')?new AppGrantConnection({store:store??new ConnectionStore(),...jobOptions}):new ManagedCodexConnection();
  await preparePrivateDirectory(directory);const uploadDirectory=join(directory,'uploads');await preparePrivateDirectory(uploadDirectory);
  const library=await Library.open(directory),assets=await Assets.open(join(directory,'assets'));
  if(seed)await seedSamples(library,assets);const jobs=new Jobs({library,assets,directory,...jobOptions,connection});const previews=new Map();let requestOrigin;let extracting=false;
  const extract=async operation=>{if(extracting)throw new AppError('job_busy',409);extracting=true;try{return await operation();}finally{extracting=false;}};
  const server=createServer(async(request,response)=>{
    const security={'x-content-type-options':'nosniff','referrer-policy':'no-referrer','cross-origin-resource-policy':'same-origin','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"};
    for(const [key,value] of Object.entries(security))response.setHeader(key,value);
    const json=(status,value)=>{response.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});response.end(JSON.stringify(value));};
    try{
      const origin=requestOrigin(request);
      if(!origin)throw new AppError('unsafe_origin',403);
      if(origin.startsWith('https:'))response.setHeader('strict-transport-security','max-age=86400');
      const url=new URL(request.url??'/',origin);if(url.origin!==origin)throw new AppError('unsafe_origin',403);
      // The loopback tunnel overwrites this transport hint. It never grants host or session trust.
      if(origin.startsWith('https:')&&request.headers['x-forwarded-proto']!=='https'){response.writeHead(308,{location:origin+url.pathname+url.search,'cache-control':'no-store'});response.end();return;}
      const path=url.pathname;const parts=path.split('/').filter(Boolean);
      if(path==='/readyz'){json(200,{ready:true});return;}
      if(path==='/api/access'&&request.method==='GET'){json(200,access?.status(request)??{required:false,configured:false,authenticated:true});return;}
      if(path.startsWith('/api/access/')&&access){
        const action=path.slice('/api/access/'.length);
        if(action==='pair'&&request.method==='GET'){json(200,access.pairing(request));return;}
        if(request.method==='POST'){
          if(action==='pair'){json(201,access.pair(request,response));return;}
          if(action==='logout'){json(200,access.logout(request,response));return;}
          const data=await jsonBody(request);
          if(action==='setup'){json(200,await access.setup(request,response,data.passphrase));return;}
          if(action==='login'){json(200,await access.login(request,response,data.passphrase));return;}
          if(action==='passphrase'){json(200,await access.change(request,response,data.current,data.passphrase));return;}
        }
        throw new AppError('not_found',404);
      }
      if(access&&path.startsWith('/api/')&&!access.authenticated(request))throw new AppError('access_required',401);
      if(access&&path.startsWith('/downloads/')&&!access.authenticated(request))throw new AppError('access_required',401);
      if(path==='/api/bootstrap'&&request.method==='GET'){let status;try{status=await connection.status();}catch(error){status={mode:connection instanceof ManagedCodexConnection?'codex':'app-grant',status:'needs-attention',planUsageGranted:false,error:safeError(error).message};}json(200,{settings:library.setting('preferences')??{theme:'nightfall',panelMode:'auto',panelWidth:360},connection:status,drafts:library.drafts(),jobs:library.jobs()});return;}
      if(path==='/api/connection'&&request.method==='GET'){json(200,await connection.status());return;}
      if(path.startsWith('/api/connection/')&&request.method==='POST'){
        const action={'/api/connection/start':'beginLogin','/api/connection/cancel':'cancelLogin','/api/connection/signout':'signout'}[path];
        if(!action||typeof connection[action]!=='function')throw new AppError('invalid_request');
        json(200,await connection[action]());return;
      }
      if(path==='/api/preferences'&&request.method==='PATCH'){const value=await jsonBody(request);if(!THEMES.includes(value.theme)||!PANEL_MODES.includes(value.panelMode)||!Number.isFinite(value.panelWidth)||value.panelWidth<320||value.panelWidth>480)throw new AppError('invalid_request');json(200,library.setting('preferences',{theme:value.theme,panelMode:value.panelMode,panelWidth:value.panelWidth}));return;}
      if(path==='/api/guides'&&request.method==='GET'){json(200,library.list({query:url.searchParams.get('q')??'',filter:url.searchParams.get('filter')??'all',tag:url.searchParams.get('tag')??'',sort:url.searchParams.get('sort')??'recent'}));return;}
      if(path==='/api/review'&&request.method==='GET'){json(200,library.review());return;}
      if(parts[0]==='api'&&parts[1]==='guides'&&parts[2]){
        const id=parts[2];
        if(parts.length===3&&request.method==='GET'){json(200,library.get(id));return;}
        if(parts[3]==='state'&&request.method==='PATCH'){json(200,library.patchState(id,await jsonBody(request)));return;}
        if(parts[3]==='answer'&&request.method==='POST'){const data=await jsonBody(request);json(200,library.checkAnswer(id,data.questionId,data));return;}
        if(parts[3]==='help'&&request.method==='POST'){const data=await jsonBody(request);const controller=new AbortController();response.once('close',()=>{if(!response.writableEnded)controller.abort();});json(200,await assist({library,connection,directory,guideId:id,lessonId:data.lessonId,mode:data.mode,question:data.question??'',signal:controller.signal}));return;}
        if(parts[3]==='archive'&&request.method==='POST'){const data=await jsonBody(request);if(typeof data.archived!=='boolean')throw new AppError('invalid_request');json(200,library.archive(id,data.archived));return;}
        if(parts[3]==='assets'&&parts[4]&&request.method==='GET'){const item=library.get(id);const asset=item.document.assets.find(a=>a.id===parts[4]);if(!asset)throw new AppError('not_found',404);const bytes=await assets.get(asset.sha256);response.writeHead(200,{'content-type':asset.mime,'cache-control':'private,no-store'});response.end(bytes);return;}
        if(parts[3]==='export'&&request.method==='GET'){const item=library.get(id);const bytes=await exportPackage(library,assets,id,{personal:url.searchParams.get('personal')==='1',originals:url.searchParams.get('originals')==='1'});response.writeHead(200,{'content-type':'application/zip','content-disposition':`attachment; filename="${item.document.title.replace(/[^a-zA-Z0-9 -]/g,'').slice(0,80)||'Learning guide'}.guide.zip"`,'cache-control':'no-store'});response.end(bytes);return;}
      }
      if(path==='/api/drafts'&&request.method==='POST'){json(201,library.createDraft(await jsonBody(request)));return;}
      if(parts[0]==='api'&&parts[1]==='drafts'&&parts[2]){
        const id=parts[2];
        if(parts.length===3&&request.method==='GET'){json(200,library.draft(id));return;}
        if(parts.length===3&&request.method==='PATCH'){json(200,library.updateDraft(id,await jsonBody(request)));return;}
        if(parts[3]==='plan'&&request.method==='PATCH'){
          const input=await jsonBody(request);const previous=library.draft(id).plan;validatePlan(input.plan);
          if(!previous||JSON.stringify(previous.sources)!==JSON.stringify(input.plan.sources)||!Array.isArray(input.selectedSources)||input.selectedSources.some(key=>!previous.sources.some(s=>s.id===key)))throw new AppError('invalid_request');
          json(200,library.editPlan(id,input.plan,input.selectedSources));return;
        }
        if(parts[3]==='research'&&request.method==='POST'){json(202,await jobs.start(id,'research'));return;}
        if(parts[3]==='generate'&&request.method==='POST'){json(202,await jobs.start(id,'generate'));return;}
        if(parts[3]==='uploads'&&request.method==='POST'){
          await extract(async()=>{
          const draft=library.draft(id);if(draft.uploads.length>=5)throw new AppError('request_too_large',413);
          const name=safeName(url.searchParams.get('name')??'');const extension=extname(name).toLowerCase();if(!name||!/^\.[a-z0-9]{1,12}$/.test(extension))throw new AppError('invalid_request');
          const bytes=await body(request,8*1024*1024);const existingBytes=(await Promise.all(draft.uploads.map(u=>stat(library.upload(u.id).path).then(s=>s.size)))).reduce((n,size)=>n+size,0);if(existingBytes+bytes.length>16*1024*1024)throw new AppError('request_too_large',413);
          const uploadId=randomUUID();const filename=join(uploadDirectory,`${uploadId}${extension}`);await writeFile(filename,bytes,{flag:'wx',mode:0o600});library.addUpload(id,uploadId,name,filename);
          try{const result=await ingest(filename,{id:uploadId,name,directory:uploadDirectory});library.finishUpload(uploadId,result);}catch(error){library.finishUpload(uploadId,null,safeError(error).message);}
          json(201,library.uploads(id).find(u=>u.id===uploadId));});return;
        }
      }
      if(parts[0]==='api'&&parts[1]==='uploads'&&parts[2]){
        const upload=library.upload(parts[2]);
        if(request.method==='DELETE'){if(extracting)throw new AppError('job_busy',409);library.removeUpload(upload.id);await rm(upload.path,{force:true});json(200,{removed:true});return;}
        if(request.method==='POST'&&parts[3]==='retry'){await extract(async()=>{try{library.finishUpload(upload.id,await ingest(upload.path,{id:upload.id,name:upload.name,directory:uploadDirectory}));}catch(error){library.finishUpload(upload.id,null,safeError(error).message);}json(200,library.uploads(upload.draft_id).find(u=>u.id===upload.id));});return;}
      }
      if(path==='/api/jobs'&&request.method==='GET'){json(200,library.jobs());return;}
      if(parts[0]==='api'&&parts[1]==='jobs'&&parts[2]){if(parts[3]==='cancel'&&request.method==='POST')json(200,jobs.cancel(parts[2]));else if(request.method==='GET')json(200,library.job(parts[2]));else throw new AppError('not_found',404);return;}
      if(path==='/api/imports/preview'&&request.method==='POST'){
        for(const [id,entry] of previews)if(entry.expiresAt<Date.now())previews.delete(id);
        if(previews.size>=4)throw new AppError('request_too_large',413);const preview=await inspectPackage(await body(request,24*1024*1024));if(preview.learning)library.cleanState(preview.document,preview.learning);
        const id=randomUUID();previews.set(id,{...preview,expiresAt:Date.now()+600000});json(200,{id,title:preview.document.title,lessons:preview.document.lessons.length,questions:preview.document.lessons.reduce((n,l)=>n+l.questions.length,0),assets:preview.document.assets.length,includesPersonal:Boolean(preview.learning),originals:preview.manifest.originals.length,existingId:library.duplicate(preview.fingerprint)});return;
      }
      if(parts[0]==='api'&&parts[1]==='imports'&&parts[2]&&parts.length===3&&request.method==='POST'){const preview=previews.get(parts[2]);if(!preview||preview.expiresAt<Date.now())throw new AppError('not_found',404);const input=await jsonBody(request);const result=await importPackage(library,assets,preview,{restorePersonal:input.restorePersonal===true,allowDuplicate:input.allowDuplicate===true});if(result.guideId)previews.delete(parts[2]);json(result.existingId?409:201,result);return;}
      if(parts[0]==='api')throw new AppError('not_found',404);
      if(request.method!=='GET'&&request.method!=='HEAD')throw new AppError('not_found',404);
      if(path==='/downloads/learning-studio-connect.mjs'){const bytes=await readFile(join(root,'dist','learning-studio-connect.mjs'));response.writeHead(200,{'content-type':'application/octet-stream','content-disposition':'attachment; filename="learning-studio-connect.mjs"'});response.end(bytes);return;}
      const webRoot=join(root,'dist','web');const relative=decodeURIComponent(path).replace(/^\/+/, '');const filename=resolve(webRoot,relative||'index.html');if(!filename.startsWith(webRoot+'/')&&filename!==join(webRoot,'index.html'))throw new AppError('not_found',404);
      let target=filename;try{if(!(await stat(target)).isFile())target=join(webRoot,'index.html');}catch{if(extname(relative))throw new AppError('not_found',404);target=join(webRoot,'index.html');}
      const bytes=await readFile(target);response.writeHead(200,{'content-type':types[extname(target)]??'application/octet-stream','cache-control':target.endsWith('index.html')?'no-store':'public,max-age=3600'});response.end(request.method==='HEAD'?undefined:bytes);
    }catch(error){if(!response.headersSent)json(error.status??(error.code==='not_found'?404:500),{error:safeError(error)});else response.end();}
  });
  server.requestTimeout=660000;server.headersTimeout=15000;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  const actualPort=server.address().port;requestOrigin=originPolicy(actualPort,externalOrigin);
  return {server,library,assets,jobs,connection,access,url:`http://127.0.0.1:${actualPort}`,close:async()=>{await jobs.close();await connection.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));library.close();access?.close();}};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {values}=parseArgs({options:{port:{type:'string'},host:{type:'string'}}});
  if(values.host&&values.host!=='127.0.0.1'&&values.host!=='localhost')throw new Error('Learning Studio binds to loopback. Configure network access separately.');
  const studio=await createStudio({port:values.port?Number(values.port):undefined});console.log(`Learning Studio is listening at ${studio.url}`);
  let stopping=false;const stop=async()=>{if(stopping)return;stopping=true;await studio.close();};process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
