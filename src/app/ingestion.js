import { spawn } from 'node:child_process';
import { readFile, mkdir, rm } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { normalizeAttachment } from '../attachments.js';
import { AppError } from './errors.js';

const scriptPath = fileURLToPath(new URL('../../scripts/extract-office.py', import.meta.url));
export async function boundedTool(command,args,{input,limit=1_500_000,timeout=40_000}={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{shell:false,stdio:['pipe','pipe','pipe'],env:{PATH:process.env.PATH,LANG:'C.UTF-8'}}); const chunks=[]; let bytes=0,done=false;
    const finish=(error,value)=>{ if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value); };
    const timer=setTimeout(()=>{child.kill('SIGKILL');finish(new AppError('extraction_failed'));},timeout);
    child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>limit){child.kill('SIGKILL');finish(new AppError('request_too_large',413));}else chunks.push(chunk);});
    child.stderr.resume();child.stdin.on('error',()=>{});child.once('error',()=>finish(new AppError('extraction_failed')));
    child.once('exit',code=>finish(code===0?null:new AppError('extraction_failed'),Buffer.concat(chunks).toString('utf8')));child.stdin.end(input);
  });
}
export async function validateImage(bytes) {
  try { const image=sharp(bytes,{limitInputPixels:24_000_000,failOn:'error',animated:false});const meta=await image.metadata();if(!['png','jpeg','webp'].includes(meta.format)||!meta.width||!meta.height||meta.pages>1)throw new Error(); await image.resize({width:1,height:1}).raw().toBuffer();return {width:meta.width,height:meta.height,mime:`image/${meta.format}`}; }catch{throw new AppError('extraction_failed');}
}
export async function ingest(filename,{id,name,directory}={}) {
  const extension=extname(name??filename).toLowerCase();const bytes=await readFile(filename);if(!bytes.length||bytes.length>8*1024*1024)throw new AppError('request_too_large',413);
  const metadata={id,name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),warnings:[],sections:[]};let sections=[];let imageInput;
  if(['.docx','.pptx','.xlsx','.epub'].includes(extension)) {
    const extracted=JSON.parse(await boundedTool('python3',[scriptPath,filename,extension])); sections=extracted.sections;metadata.warnings=extracted.warnings;
  }else if(extension==='.pdf') {
    const info=await boundedTool('pdfinfo',['-'],{input:bytes});const pages=Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);if(!pages||pages>30)throw new AppError('request_too_large',413);
    const text=await boundedTool('pdftotext',['-layout','-enc','UTF-8','-','-'],{input:bytes});const values=text.split('\f');let ocrPages=0;
    const scratch=join(directory,`ocr-${id}`);await mkdir(scratch,{mode:0o700,recursive:true});
    try {
      for(let page=1;page<=pages;page++) {
        let content=(values[page-1]??'').trim();let method='text';
        if(content.length<12) {
          if(++ocrPages>10){metadata.warnings.push(`Page ${page} was not read: the 10-page OCR limit was reached.`);continue;}
          const prefix=join(scratch,`page-${page}`);
          try { await boundedTool('pdftoppm',['-f',String(page),'-l',String(page),'-scale-to','2200','-singlefile','-png',filename,prefix],{timeout:30_000});content=(await boundedTool('tesseract',[`${prefix}.png`,'stdout','-l','eng','--psm','3'],{timeout:30_000})).trim();method='ocr'; }
          catch {metadata.warnings.push(`Page ${page} could not be read with English OCR.`);continue;}
        }
        if(content)sections.push({label:`Page ${page}${method==='ocr'?' · English OCR':''}`,text:content});else metadata.warnings.push(`Page ${page} contains no readable text.`);
      }
    }finally{await rm(scratch,{recursive:true,force:true});}
    metadata.pages=pages;if(ocrPages)metadata.warnings.push('OCR used English recognition; verify names, numbers and symbols in the preview.');
  }else if(['.png','.jpg','.jpeg','.webp'].includes(extension)) {
    const image=await validateImage(bytes);Object.assign(metadata,image,{kind:'image'});imageInput={type:'image',url:`data:${image.mime};base64,${bytes.toString('base64')}`};
    try{const text=(await boundedTool('tesseract',[filename,'stdout','-l','eng','--psm','3'],{timeout:30_000})).trim();if(text)sections.push({label:'Image · English OCR',text});}catch{}
    if(!sections.length)metadata.warnings.push('No text extracted. The image is available as a visual input to a compatible model.');
  }else {
    const result=await normalizeAttachment(filename);const document=JSON.parse(result.input.text);sections=[{label:'Text',text:document.content}];
  }
  if(!sections.length&&!imageInput)throw new AppError('extraction_failed');
  if(sections.reduce((sum,s)=>sum+s.text.length,0)>150000)throw new AppError('request_too_large',413);
  metadata.kind??='document';metadata.sections=sections;metadata.characters=sections.reduce((sum,s)=>sum+s.text.length,0);
  const input=imageInput??{type:'text',text:JSON.stringify({sourceId:id,name,sections})};
  return {metadata,input};
}
