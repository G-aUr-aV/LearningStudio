import yauzl from 'yauzl';
import { zipSync, strToU8 } from 'fflate';
import { validateDocument } from './schema.js';
import { digest } from './assets.js';
import { validateImage } from './ingestion.js';
import { AppError } from './errors.js';

export async function readArchive(bytes){
  if(bytes.length>24*1024*1024)throw new AppError('request_too_large',413);
  return new Promise((resolve,reject)=>{
    yauzl.fromBuffer(bytes,{lazyEntries:true,validateEntrySizes:true,strictFileNames:true},(error,zip)=>{
      if(error){reject(new AppError('package_invalid'));return;}
      const files=new Map();let size=0,done=false,count=0;
      const fail=error=>{if(done)return;done=true;zip.close();reject(error instanceof AppError?error:new AppError('package_invalid'));};
      zip.on('error',fail);zip.on('end',()=>{if(!done){done=true;resolve(files);}});
      zip.on('entry',entry=>{
        const name=entry.fileName;const mode=(entry.externalFileAttributes>>>16)&0xf000;
        if(++count>100||entry.generalPurposeBitFlag&1||mode===0xa000||!/^((manifest|guide|learning)\.json|assets\/[a-f0-9]{64}|originals\/[a-f0-9]{64})$/.test(name)||files.has(name)||entry.uncompressedSize>8*1024*1024||size+entry.uncompressedSize>64*1024*1024){fail(new AppError('package_invalid'));return;}
        zip.openReadStream(entry,(error,stream)=>{
          if(error){fail(error);return;}const chunks=[];let entrySize=0;
          stream.on('data',chunk=>{entrySize+=chunk.length;size+=chunk.length;if(entrySize>8*1024*1024||size>64*1024*1024){stream.destroy();fail(new AppError('request_too_large',413));}else chunks.push(chunk);});
          stream.on('error',fail);stream.on('end',()=>{if(done)return;files.set(name,Buffer.concat(chunks));zip.readEntry();});
        });
      });zip.readEntry();
    });
  });
}
function parse(bytes){try{return JSON.parse(bytes.toString('utf8'));}catch{throw new AppError('package_invalid');}}
export async function inspectPackage(bytes){
  const files=await readArchive(bytes);const manifest=files.has('manifest.json')?parse(files.get('manifest.json')):null;
  if(manifest?.format!=='learning-studio-guide')throw new AppError('package_invalid');if(manifest.version!==1)throw new AppError('package_version');
  if(Object.keys(manifest).some(key=>!['format','version','guideSha256','assets','learningSha256','originals'].includes(key))||!Array.isArray(manifest.assets)||manifest.assets.length>20||!Array.isArray(manifest.originals)||manifest.originals.length>10)throw new AppError('package_invalid');
  const content=files.get('guide.json');if(!content||content.length>1_500_000||digest(content)!==manifest.guideSha256)throw new AppError('package_invalid');
  const document=validateDocument(parse(content));const expected=new Set(['manifest.json','guide.json']);
  if(new Set(document.assets.map(a=>a.sha256)).size!==manifest.assets.length||new Set(manifest.assets).size!==manifest.assets.length)throw new AppError('package_asset_missing');
  for(const asset of document.assets){
    if(!manifest.assets.includes(asset.sha256))throw new AppError('package_asset_missing');const path=`assets/${asset.sha256}`;const data=files.get(path);
    if(!data||digest(data)!==asset.sha256)throw new AppError('package_asset_missing');const info=await validateImage(data);if(info.mime!==asset.mime)throw new AppError('package_invalid');expected.add(path);
  }
  let learning=null;
  if(manifest.learningSha256){const data=files.get('learning.json');if(!data||data.length>500000||digest(data)!==manifest.learningSha256)throw new AppError('package_invalid');learning=parse(data);expected.add('learning.json');}
  for(const original of manifest.originals){if(!original||typeof original.id!=='string'||typeof original.name!=='string'||original.name.length>200||!/^[a-f0-9]{64}$/.test(original.sha256))throw new AppError('package_invalid');const path=`originals/${original.sha256}`;const data=files.get(path);if(!data||digest(data)!==original.sha256)throw new AppError('package_invalid');expected.add(path);}
  if([...files.keys()].some(path=>!expected.has(path)))throw new AppError('package_invalid');
  return {document,learning,files,manifest,fingerprint:manifest.guideSha256};
}
export async function exportPackage(library,assets,id,{personal=false,originals=false}={}){
  const item=library.get(id);const guide=strToU8(JSON.stringify(item.document));const files={'guide.json':guide};
  const manifest={format:'learning-studio-guide',version:1,guideSha256:digest(guide),assets:[...new Set(item.document.assets.map(a=>a.sha256))],originals:[]};
  for(const asset of item.document.assets)files[`assets/${asset.sha256}`]=await assets.get(asset.sha256);
  if(personal){const learning=strToU8(JSON.stringify(item.state));files['learning.json']=learning;manifest.learningSha256=digest(learning);}
  if(originals){for(const original of library.originals(id)){manifest.originals.push(original);files[`originals/${original.sha256}`]=await assets.get(original.sha256);}}
  files['manifest.json']=strToU8(JSON.stringify(manifest));const result=Buffer.from(zipSync(files,{level:6}));if(result.length>24*1024*1024)throw new AppError('request_too_large',413);return result;
}
export async function importPackage(library,assets,preview,{restorePersonal=false,allowDuplicate=false}={}){
  const duplicate=library.duplicate(preview.fingerprint);if(duplicate&&!allowDuplicate)return {existingId:duplicate};
  // Validate all state and required images before changing the library.
  const state=restorePersonal&&preview.learning?library.cleanState(preview.document,preview.learning):{};
  for(const asset of preview.document.assets)await assets.put(preview.files.get(`assets/${asset.sha256}`));
  for(const original of preview.manifest.originals)await assets.put(preview.files.get(`originals/${original.sha256}`),{image:false});
  const item=library.insert(preview.document,{kind:'imported',state,fingerprint:preview.fingerprint,originals:preview.manifest.originals});return {guideId:item.id};
}
