import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request as httpRequest} from 'node:http';
import sharp from 'sharp';
import {zipSync,strToU8} from 'fflate';
import {Library} from '../src/app/database.js';
import {Assets,digest} from '../src/app/assets.js';
import {seedSamples} from '../src/app/samples.js';
import {exportPackage,inspectPackage,importPackage,readArchive} from '../src/app/packages.js';
import {ingest} from '../src/app/ingestion.js';
import {createStudio} from '../src/server.js';
import {assist} from '../src/app/assist.js';
import {codexOutputSchema} from '../src/codex-schema.js';
import {planSchema,validatePlan,documentSchema,validateDocument} from '../src/app/schema.js';
import {illumination,retrySchedule,retryHistogram,learningCounts} from '../shared/models.js';

async function fixture(t,{seed=true}={}){const directory=await mkdtemp(join(tmpdir(),'studio-app-test-'));const library=await Library.open(directory);const assets=await Assets.open(join(directory,'assets'));if(seed)await seedSamples(library,assets);t.after(async()=>{try{library.close();}catch{}await rm(directory,{recursive:true,force:true});});return {directory,library,assets,moon:seed?library.get(library.list().find(g=>g.tags.includes('Space')).id):null};}
const draftBody={topic:'A synthetic topic',outcome:'Explain the cause',notes:'',links:[],level:'beginner',minutes:20};

test('library persists location, drafts and personal notes; full-text search finds a section through its note',async t=>{
  const {library,moon,directory}=await fixture(t);const lesson=moon.document.lessons[0],question=lesson.questions[0];
  library.patchState(moon.id,{lastLessonId:lesson.id,notes:{[lesson.id]:'Zephyr checkpoint — my own analogy'},answers:{[question.id]:{draft:'1',status:'draft',flagged:true}},lessons:{[lesson.id]:{model:{angle:135},bookmarked:true}}});
  const matches=library.list({query:'zephyr checkpoint'});assert.equal(matches.length,1);assert.equal(matches[0].matches[0].lessonId,lesson.id);assert.ok(matches[0].matches[0].snippet.includes('Zephyr'));
  assert.equal(library.get(moon.id).counts.read,0);assert.equal(library.get(moon.id).counts.answered,0);
  const dbFile=join(directory,'library.sqlite');library.close();const reopened=new Library(dbFile);t.after(()=>reopened.close());const saved=reopened.get(moon.id);
  assert.equal(saved.state.answers[question.id].draft,'1');assert.equal(saved.state.lessons[lesson.id].model.angle,135);assert.ok(saved.state.notes[lesson.id].includes('Zephyr'));
});

test('answer correctness, reading progress and self-assessment remain distinct',async t=>{
  const {library,moon}=await fixture(t);const lesson=moon.document.lessons[0],choice=lesson.questions[0],teach=lesson.questions.find(q=>q.type==='teach-back');
  library.checkAnswer(moon.id,choice.id,{value:'0'});assert.equal(library.get(moon.id).counts.revisit,1);assert.equal(library.get(moon.id).counts.read,0);
  library.checkAnswer(moon.id,choice.id,{value:'1'});const result=library.get(moon.id);assert.equal(result.counts.answered,1);assert.equal(result.state.answers[choice.id].attempts.at(-1).withHelp,true);
  library.checkAnswer(moon.id,teach.id,{value:'My own explanation.',reveal:true});assert.equal(library.get(moon.id).state.answers[teach.id].status,'draft');
  library.checkAnswer(moon.id,teach.id,{value:'My own explanation.',selfAssessment:'understood'});assert.equal(library.get(moon.id).state.answers[teach.id].attempts.at(-1).correct,null);
  assert.equal(library.get(moon.id).counts.read,0);
});

test('default export excludes personal learning, and an independent installation can restore every required asset',async t=>{
  const a=await fixture(t),b=await fixture(t,{seed:false});const lesson=a.moon.document.lessons[0];a.library.patchState(a.moon.id,{notes:{[lesson.id]:'PRIVATE TEST NOTE'},lessons:{[lesson.id]:{read:true}}});
  const bytes=await exportPackage(a.library,a.assets,a.moon.id);const preview=await inspectPackage(bytes);
  assert.equal(a.library.duplicate(preview.fingerprint),a.moon.id);assert.equal(preview.learning,null);assert.equal(preview.files.has('learning.json'),false);assert.equal(preview.files.get('guide.json').toString().includes('PRIVATE TEST NOTE'),false);
  const imported=await importPackage(b.library,b.assets,preview);const item=b.library.get(imported.guideId);assert.equal(item.counts.read,0);assert.deepEqual(item.state.notes,{});
  for(const asset of item.document.assets)assert.equal(digest(await b.assets.get(asset.sha256)),asset.sha256);
  assert.equal(item.document.lessons[0].visual.type,'moon-phases');assert.ok(item.document.lessons.some(l=>l.questions.some(q=>q.type==='teach-back')));
});

test('personal history is restored only when explicitly selected; duplicates preserve existing guides',async t=>{
  const a=await fixture(t),b=await fixture(t,{seed:false});const lesson=a.moon.document.lessons[0];a.library.patchState(a.moon.id,{notes:{[lesson.id]:'My private analogy'},lessons:{[lesson.id]:{read:true}}});
  const preview=await inspectPackage(await exportPackage(a.library,a.assets,a.moon.id,{personal:true}));
  const clean=await importPackage(b.library,b.assets,preview);assert.equal(b.library.get(clean.guideId).state.notes[lesson.id],undefined);
  const duplicate=await importPackage(b.library,b.assets,preview);assert.equal(duplicate.existingId,clean.guideId);assert.equal(b.library.list().length,1);
  const restored=await importPackage(b.library,b.assets,preview,{allowDuplicate:true,restorePersonal:true});assert.equal(b.library.get(restored.guideId).state.notes[lesson.id],'My private analogy');assert.equal(b.library.get(restored.guideId).counts.read,1);assert.equal(b.library.list().length,2);
});

test('unsafe, incompatible and incomplete packages are rejected before changing the library',async t=>{
  const {library,assets,moon}=await fixture(t);const original=await exportPackage(library,assets,moon.id);const files=await readArchive(original);const copy=()=>Object.fromEntries([...files]);
  const missing=copy();delete missing[Object.keys(missing).find(path=>path.startsWith('assets/'))];await assert.rejects(inspectPackage(Buffer.from(zipSync(missing))),{code:'package_asset_missing'});
  const future=copy();const manifest=JSON.parse(future['manifest.json']);manifest.version=999;future['manifest.json']=strToU8(JSON.stringify(manifest));await assert.rejects(inspectPackage(Buffer.from(zipSync(future))),{code:'package_version'});
  await assert.rejects(inspectPackage(Buffer.from(zipSync({'../outside.txt':strToU8('unsafe')}))),{code:'package_invalid'});
  const executable=copy();const guide=JSON.parse(executable['guide.json']);guide.lessons[0].visual.type='arbitrary-script';executable['guide.json']=strToU8(JSON.stringify(guide));const updated=JSON.parse(executable['manifest.json']);updated.guideSha256=digest(executable['guide.json']);executable['manifest.json']=strToU8(JSON.stringify(updated));await assert.rejects(inspectPackage(Buffer.from(zipSync(executable))),{code:'package_invalid'});
  assert.equal(library.list().length,2);
});

test('archive limits and reserved IDs reject malicious payloads',async t=>{
  const {library,moon}=await fixture(t);const bomb=Buffer.from(zipSync({'guide.json':new Uint8Array(9*1024*1024)},{level:9}));await assert.rejects(readArchive(bomb),{code:'package_invalid'});
  assert.throws(()=>library.patchState(moon.id,JSON.parse('{"answers":{"__proto__":{"status":"answered"}}}')),{code:'invalid_request'});
  const document=structuredClone(moon.document);document.lessons[0].questions[0].id='constructor';assert.throws(()=>library.insert(document),{code:'package_invalid'});assert.equal(Object.prototype.status,undefined);
  library.patchState(moon.id,{lessons:{[moon.document.lessons[0].id]:{model:{attempts:1e30,base:-3,step:1e20,angle:450}}}});assert.deepEqual(library.get(moon.id).state.lessons[moon.document.lessons[0].id].model,{attempts:6,base:250,step:29,angle:90});
});

test('Office and EPUB extraction retain paragraph, presentation order, sheet names and ebook section provenance',async t=>{
  const {directory}=await fixture(t,{seed:false});const xml=s=>strToU8(s);const files={
    docx:{'word/document.xml':xml('<document><p><t>A first paragraph</t></p><p><t>Another idea</t></p></document>')},
    pptx:{'ppt/slides/slide1.xml':xml('<slide><t>Actually second</t></slide>'),'ppt/slides/slide2.xml':xml('<slide><t>Actually first</t></slide>'),'ppt/presentation.xml':xml('<presentation xmlns:r="urn:relationships"><sldIdLst><sldId r:id="r2"/><sldId r:id="r1"/></sldIdLst></presentation>'),'ppt/_rels/presentation.xml.rels':xml('<Relationships><Relationship Id="r1" Target="slides/slide1.xml"/><Relationship Id="r2" Target="slides/slide2.xml"/></Relationships>')},
    xlsx:{'xl/workbook.xml':xml('<workbook xmlns:r="urn:relationships"><sheets><sheet name="Costs" r:id="r2"/><sheet name="Income" r:id="r1"/></sheets></workbook>'),'xl/_rels/workbook.xml.rels':xml('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>'),'xl/worksheets/sheet1.xml':xml('<worksheet><row r="1"><c r="A1"><v>100</v></c></row></worksheet>'),'xl/worksheets/sheet2.xml':xml('<worksheet><row r="1"><c r="A1"><f>SUM(A2:A3)</f><v>25</v></c></row></worksheet>')},
    epub:{'META-INF/container.xml':xml('<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>'),'OEBPS/book.opf':xml('<package><manifest><item id="chapter" href="chapter.xhtml"/></manifest><spine><itemref idref="chapter"/></spine></package>'),'OEBPS/chapter.xhtml':xml('<!DOCTYPE html><html><body><h1>A chapter</h1><p>Readable&nbsp;ebook text</p><script>do not extract this</script></body></html>')},
  };
  for(const [type,entries] of Object.entries(files)){
    const filename=join(directory,`fixture.${type}`);await writeFile(filename,zipSync(entries));const result=await ingest(filename,{id:`input-${type}`,name:`fixture.${type}`,directory});assert.ok(result.metadata.characters>0);
    if(type==='pptx'){assert.ok(result.metadata.sections[0].text.includes('Actually first'));assert.equal(result.metadata.sections[0].label,'Slide 1');}
    if(type==='xlsx'){assert.ok(result.metadata.sections[0].label.includes('Costs'));assert.ok(result.metadata.sections[0].text.includes('25'));assert.ok(result.metadata.sections[0].text.includes('not executed'));}
    if(type==='epub'){assert.equal(result.input.text.includes('do not extract this'),false);assert.ok(result.metadata.sections[0].text.includes('Readable\u00a0ebook'));}
  }
});

test('document entities and malformed images are rejected safely',async t=>{
  const {directory}=await fixture(t,{seed:false});const filename=join(directory,'unsafe.docx');await writeFile(filename,zipSync({'word/document.xml':strToU8('<!DOCTYPE x [<!ENTITY attack "expansion">]><document><p>&attack;</p></document>')}));await assert.rejects(ingest(filename,{id:'unsafe',name:'unsafe.docx',directory}),{code:'extraction_failed'});
  const image=join(directory,'not-real.png');await writeFile(image,Buffer.from([137,80,78,71,13,10,26,10,0,0]));await assert.rejects(ingest(image,{id:'image',name:'not-real.png',directory}),{code:'extraction_failed'});
});

test('a genuinely scanned PDF is read with OCR and retains its page provenance',async t=>{
  const {directory}=await fixture(t,{seed:false});
  // A raster-only fixture with no PDF text objects. This is test input, not app artwork.
  const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="450"><rect width="1800" height="450" fill="white"/><text x="80" y="140" font-size="65" font-family="sans-serif" fill="black">Evaporation changes liquid into vapor.</text><text x="80" y="270" font-size="65" font-family="sans-serif" fill="black">Condensation forms liquid droplets.</text></svg>');
  const image=await sharp(svg).jpeg({quality:95}).toBuffer();const stream=Buffer.from('q 612 0 0 153 0 0 cm /Scan Do Q');
  const objects=[Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 153] /Resources << /XObject << /Scan 4 0 R >> >> /Contents 5 0 R >>'),Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1800 /Height 450 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`),image,Buffer.from('\nendstream')]),Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`),stream,Buffer.from('\nendstream')])];
  let pdf=Buffer.from('%PDF-1.4\n');const offsets=[];for(let i=0;i<objects.length;i++){offsets.push(pdf.length);pdf=Buffer.concat([pdf,Buffer.from(`${i+1} 0 obj\n`),objects[i],Buffer.from('\nendobj\n')]);}const xref=pdf.length;pdf=Buffer.concat([pdf,Buffer.from(`xref\n0 6\n0000000000 65535 f \n${offsets.map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)]);
  const filename=join(directory,'scan.pdf');await writeFile(filename,pdf);const result=await ingest(filename,{id:'scan',name:'scan.pdf',directory});assert.equal(result.metadata.pages,1);assert.ok(result.metadata.sections[0].label.includes('OCR'));assert.ok(result.input.text.toLowerCase().includes('evaporation'));assert.ok(result.input.text.toLowerCase().includes('condensation'));
});

test('HTTP API preserves saved guides without AI and blocks cross-origin mutations and host rebinding',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'studio-http-app-'));const store={read:async()=>null};const studio=await createStudio({directory,port:0,store});t.after(async()=>{await studio.close();await rm(directory,{recursive:true,force:true});});
  const request=async(path,method='GET',value,extra={})=>{const response=await fetch(studio.url+path,{method,headers:method==='GET'?extra:{origin:studio.url,'x-studio-request':'1','content-type':'application/json',...extra},body:value===undefined?undefined:JSON.stringify(value)});return {response,value:await response.json()};};
  const guides=await request('/api/guides');assert.equal(guides.value.length,2);const id=guides.value[0].id;assert.equal((await request(`/api/guides/${id}`)).response.status,200);
  assert.equal((await request('/api/drafts','POST',draftBody,{origin:'https://attacker.example'})).response.status,403);
  const rebindingStatus=await new Promise((resolve,reject)=>{const request=httpRequest(studio.url+'/api/guides',{headers:{host:'attacker.example'}},response=>{response.resume();resolve(response.statusCode);});request.on('error',reject);request.end();});assert.equal(rebindingStatus,403);
  const draft=await request('/api/drafts','POST',draftBody);assert.equal(draft.response.status,201);
  const upload=await fetch(`${studio.url}/api/drafts/${draft.value.id}/uploads?name=notes.md`,{method:'POST',headers:{origin:studio.url,'x-studio-request':'1','content-type':'application/octet-stream'},body:'# A supplied note\nThe observer viewpoint matters.'});assert.equal(upload.status,201);const input=await upload.json();assert.equal(input.status,'ready');assert.ok(input.metadata.sections[0].text.includes('viewpoint'));
  const invalid=await fetch(`${studio.url}/api/drafts/${draft.value.id}/uploads?name=unsupported.doc`,{method:'POST',headers:{origin:studio.url,'x-studio-request':'1'},body:'A legacy binary document is unsupported'});assert.equal(invalid.status,201);assert.equal((await invalid.json()).status,'failed');
  const exported=await fetch(`${studio.url}/api/guides/${id}/export`);assert.equal(exported.status,200);const archive=Buffer.from(await exported.arrayBuffer());
  const previewResponse=await fetch(`${studio.url}/api/imports/preview`,{method:'POST',headers:{origin:studio.url,'x-studio-request':'1'},body:archive});assert.equal(previewResponse.status,200);const preview=await previewResponse.json();assert.equal(preview.existingId,id);assert.equal(preview.includesPersonal,false);
  const duplicate=await request(`/api/imports/${preview.id}`,'POST',{});assert.equal(duplicate.response.status,409);assert.equal(duplicate.value.existingId,id);
  const job=await request(`/api/drafts/${draft.value.id}/research`,'POST',{});assert.equal(job.response.status,409);assert.equal(job.value.error.code,'connection_required');assert.equal(studio.library.list().length,2);
  store.read=async()=>{throw new Error('Synthetic unreadable connection');};const offline=await request('/api/bootstrap');assert.equal(offline.response.status,200);assert.equal(offline.value.connection.status,'needs-attention');assert.equal((await request('/api/guides')).value.length,2);
});

test('an authenticated HTTPS proxy can use one configured host without trusting forwarded headers or weakening CSRF',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'studio-public-origin-'));
  const externalOrigin='https://studio.example.com';
  const studio=await createStudio({directory,port:0,externalOrigin,accessDirectory:join(directory,'access'),store:{read:async()=>null}});
  t.after(async()=>{await studio.close();await rm(directory,{recursive:true,force:true});});
  const pairingRequest={headers:{},socket:{remoteAddress:'fixture'}};let setCookies;const pairing=studio.access.pair(pairingRequest,{setHeader:(_,value)=>{setCookies=value;}});pairingRequest.headers.cookie=setCookies.split(';')[0];studio.access.approve(pairing.code);await studio.access.setup(pairingRequest,{setHeader:(_,value)=>{setCookies=value;}},'Synthetic test passphrase');const authCookie=setCookies[0].split(';')[0];
  const request=(path='/api/guides',headers={},method='GET',value)=>new Promise((resolve,reject)=>{
    const req=httpRequest(studio.url,{path,method,headers:{host:'studio.example.com',cookie:authCookie,'x-forwarded-proto':'https',...headers}},res=>{
      const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}));
    });req.on('error',reject);req.end(value===undefined?undefined:JSON.stringify(value));
  });
  const insecure=await request('/api/access',{'x-forwarded-proto':'http'});assert.equal(insecure.status,308);assert.equal(insecure.headers.location,externalOrigin+'/api/access');
  const guides=await request();assert.equal(guides.status,200);assert.equal(JSON.parse(guides.body).length,2);
  assert.equal(guides.headers['strict-transport-security'],'max-age=86400');
  const id=JSON.parse(guides.body)[0].id;assert.equal((await request(`/api/guides/${id}/export`)).status,200);
  const headers={origin:externalOrigin,'x-studio-request':'1','content-type':'application/json'};
  assert.equal((await request('/api/drafts',headers,'POST',draftBody)).status,201);
  for(const overrides of [{origin:'https://attacker.example'},{origin:'http://studio.example.com'},{origin:studio.url},{origin:''},{'x-studio-request':''}]){
    assert.equal((await request('/api/drafts',{...headers,...overrides},'POST',draftBody)).status,403);
  }
  assert.equal((await request('/api/guides',{host:'attacker.example','x-forwarded-host':'studio.example.com','x-forwarded-proto':'https'})).status,403);
  assert.equal((await request('/api/guides',{host:new URL(studio.url).host,origin:externalOrigin,'x-forwarded-host':'studio.example.com'})).status,403);
  assert.equal((await request('https://attacker.example/api/guides')).status,403);
  assert.equal((await fetch(studio.url+'/readyz')).status,200);
  assert.equal(studio.server.address().address,'127.0.0.1');
});

test('public origin configuration fails closed before opening a library for invalid values',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'studio-origin-config-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  for(const externalOrigin of ['http://studio.example.com','https://studio.example.com/','https://studio.example.com/path','https://user:password@studio.example.com','https://studio.example.com?query=1','https://studio.example.com#hash','https://*.example.com','null']){
    await assert.rejects(createStudio({directory,port:0,externalOrigin,seed:false,store:{read:async()=>null}}),/STUDIO_PUBLIC_ORIGIN/);
  }
  await assert.rejects(readFile(join(directory,'library.sqlite')),{code:'ENOENT'});
});

test('the research-review-generation contract works with a synthetic Codex peer and freezes selected source scope',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'studio-job-app-'));let outputCount=0;
  const source={id:'source',kind:'web',title:'Synthetic primary source',locator:'https://example.com/evidence',excerpt:'An invented fixture for testing, not real evidence.',checkedAt:'2026-10-21'};
  const plan={title:'A synthetic guide',objective:'Understand the fixture',runningExample:'An illustrative example',lessons:[{id:'first',title:'First lesson',focus:'A cause'},{id:'second',title:'Second lesson',focus:'An application'}],sources:[source],uncertainties:[]};
  const document={formatVersion:1,title:plan.title,summary:'A synthetic guide generated by a test peer.',tags:['Test'],level:'Beginner',minutes:20,sources:[source],assets:[],lessons:plan.lessons.map((l,i)=>({id:l.id,group:'A group',title:l.title,kicker:'A short focus',explanation:'An explanation',example:{title:'An example',body:'Something concrete'},claims:[{text:'A synthetic claim',sourceIds:['source']}],visual:{type:'sequence',caption:'A test sequence',steps:['First','Then'],payload:'',assetIds:[],assumptions:'Illustrative'},questions:[{id:`q${i}`,type:'choice',prompt:'What happens?',choices:['First','Second'],correctIndex:0,explanation:'First precedes second.',hint:'Look at the order.',sourceIds:['source']}]}))};
  const store={read:async()=>({status:'connected',scopes:['chatgpt.tokens.use.direct']}),locked:async fn=>fn({})};
  const studio=await createStudio({directory,port:0,seed:false,store,jobOptions:{oauth:{access:async()=>({tokens:{accessToken:'synthetic-only'}})},models:async()=>[{slug:'test-model'}],createClient:async()=>({startThread:async()=> 'test-thread',close:async()=>{},runTurn:async()=>({text:JSON.stringify(++outputCount===1?plan:document),items:[{type:'webSearch',action:{type:'openPage',url:source.locator}}]})})}});t.after(async()=>{await studio.close();await rm(directory,{recursive:true,force:true});});
  const draft=studio.library.createDraft(draftBody);const research=await studio.jobs.start(draft.id,'research');
  const wait=async id=>{for(let n=0;n<100;n++){const job=studio.library.job(id);if(!['queued','running'].includes(job.status))return job;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('Synthetic job timed out');};
  assert.equal((await wait(research.id)).status,'completed');assert.equal(studio.library.draft(draft.id).plan.title,plan.title);
  const edited=studio.library.draft(draft.id);edited.plan.lessons[0].title='Owner-approved title';studio.library.editPlan(draft.id,edited.plan,['source']);
  const generated=await studio.jobs.start(draft.id,'generate');const done=await wait(generated.id);assert.equal(done.status,'completed');assert.equal(studio.library.get(done.result.guideId).document.lessons[0].title,'Owner-approved title');
  studio.library.updateDraft(draft.id,{...draftBody,topic:'A different question'});await assert.rejects(studio.jobs.start(draft.id,'generate'),{code:'draft_changed'});
});

test('40 lessons and 30-question chapters remain valid, searchable and independently persistent',async t=>{
  const {library,moon}=await fixture(t);const document=structuredClone(moon.document);document.title='Long-guide navigation test';document.assets=[];
  const base=document.lessons.find(l=>l.visual.type==='sequence');document.lessons=Array.from({length:40},(_,i)=>({...structuredClone(base),id:`chapter-${i}`,group:`Group ${Math.floor(i/8)+1}`,title:`Chapter ${i+1}`,questions:Array.from({length:i===20?30:6},(_,j)=>({...structuredClone(base.questions[j%base.questions.length]),id:`question-${i}-${j}`,prompt:`Checkpoint ${i+1}.${j+1}`}))}));
  const item=library.insert(document,{kind:'sample'});const id='question-20-29';library.patchState(item.id,{lastLessonId:'chapter-20',lastQuestionId:id,answers:{[id]:{draft:'My checkpoint survives',status:'draft',flagged:true}}});const saved=library.get(item.id);assert.equal(saved.document.lessons.length,40);assert.equal(saved.document.lessons[20].questions.length,30);assert.equal(saved.state.answers[id].draft,'My checkpoint survives');assert.equal(library.list({query:'Checkpoint 21'}).some(g=>g.id===item.id),true);
});

test('phase geometry and retry timing preserve their stated invariants',()=>{
  assert.equal(illumination(0),0);assert.ok(Math.abs(illumination(90)-0.5)<0.00001);assert.equal(illumination(180),1);assert.ok(Math.abs(illumination(270)-0.5)<0.00001);
  const fixed=retrySchedule({attempts:4,base:500,jitter:false});assert.deepEqual(fixed.map(x=>x.wait),[0,500,1000,2000]);const jitter=retrySchedule({attempts:4,base:500,jitter:true});assert.ok(jitter.every((x,i)=>x.wait<=fixed[i].wait));assert.deepEqual(retrySchedule({seed:7}),retrySchedule({seed:7}));
  for(const attempts of [2,6])for(const base of [250,2000])for(const jitter of [true,false]){const histogram=retryHistogram({attempts,base,jitter});assert.equal(histogram.bins.reduce((n,v)=>n+v,0),24*(attempts-1));}
});

test('restart keeps drafts and partial inputs, but never silently restarts interrupted AI work',async t=>{
  const {library,directory}=await fixture(t,{seed:false});const draft=library.createDraft(draftBody);
  const job=library.createJob(draft.id,'research');library.updateJob(job.id,{status:'running',phase:'researching'});
  const filename=join(directory,'source.txt');await writeFile(filename,'Unprocessed source material');library.addUpload(draft.id,'pending-upload','source.txt',filename);
  const revision=library.draft(draft.id).revision;library.close();const recovered=new Library(join(directory,'library.sqlite'));t.after(()=>recovered.close());
  assert.equal(recovered.job(job.id).status,'interrupted');assert.equal(recovered.draft(draft.id).topic,draftBody.topic);
  assert.equal(recovered.upload('pending-upload').status,'failed');assert.equal(await readFile(filename,'utf8'),'Unprocessed source material');
  recovered.finishUpload('pending-upload',await ingest(filename,{id:'pending-upload',name:'source.txt',directory}));
  assert.equal(recovered.upload('pending-upload').status,'ready');assert.ok(recovered.draft(draft.id).revision>revision);assert.equal(recovered.list().length,0);
});

test('contextual help validates saved-source references and never changes a guide by itself',async t=>{
  const {library,directory,moon}=await fixture(t);let closed=0,sourceId=moon.document.sources[0].id;
  const options={library,directory,guideId:moon.id,lessonId:moon.document.lessons[0].id,mode:'simplify',question:'',store:{locked:async fn=>fn({})},oauth:{access:async()=>({tokens:{accessToken:'synthetic-only'}})},models:async()=>[{slug:'fixture'}],createClient:async()=>({startThread:async()=> 'help-fixture',runTurn:async()=>({text:JSON.stringify({answer:'A synthetic simpler explanation.',sourceIds:[sourceId],uncertainty:''})}),close:async()=>{closed++;}})};
  const before=JSON.stringify(library.get(moon.id));assert.equal((await assist(options)).answer,'A synthetic simpler explanation.');assert.equal(JSON.stringify(library.get(moon.id)),before);
  sourceId='invented-source';await assert.rejects(assist(options),{code:'invalid_request'});assert.equal(closed,2);
});


test('the subscription wire schema preserves structure while local validation still rejects invalid IDs and oversized content',async t=>{
  const {moon}=await fixture(t);
  const original=JSON.stringify(documentSchema),wire=codexOutputSchema(documentSchema);
  assert.equal(JSON.stringify(documentSchema),original);assert.deepEqual(wire.required,documentSchema.required);assert.equal(wire.additionalProperties,false);assert.equal(wire.properties.lessons.items.properties.id.type,'string');assert.equal(wire.properties.formatVersion.type,'number');
  const bad=structuredClone(moon.document);bad.lessons[0].id='../outside';assert.throws(()=>validateDocument(bad));bad.lessons[0].id=moon.document.lessons[0].id;bad.lessons[0].title='x'.repeat(201);assert.throws(()=>validateDocument(bad));
  const plan={title:'A valid plan',objective:'Learn the cause',runningExample:'A lamp and globe',lessons:[{id:'first',title:'First',focus:'Cause'},{id:'second',title:'Second',focus:'Effect'}],sources:moon.document.sources,uncertainties:[]};assert.equal(validatePlan(plan),plan);plan.lessons[0].id='invalid id';assert.throws(()=>validatePlan(plan));assert.deepEqual(codexOutputSchema(planSchema).properties.sources.items.properties.kind.enum,['web','upload']);
});
