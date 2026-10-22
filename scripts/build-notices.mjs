import {readFile,readdir,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
const lock=JSON.parse(await readFile('package-lock.json','utf8'));
let notices='Learning Studio runtime dependency notices\nApplication code: MIT; third-party code keeps the notices below.\n\n';
for(const [path,entry] of Object.entries(lock.packages)){
  if(!path||entry.dev)continue;
  let files;try{files=await readdir(path);}catch{continue;}
  const licenses=files.filter(name=>/^(licen[cs]e|copying|notice|ofl)([.-]|$)/i.test(name));
  for(const name of licenses){let text;try{text=await readFile(join(path,name),'utf8');}catch{continue;}notices+=`\n--- ${path.replace(/^node_modules\//,'')} ${entry.version} / ${name} ---\n${text}\n`;}
  // Sharp's prebuilt libvips package keeps the dependency notices in lib/.
  if(path.includes('sharp-libvips-')){
    const collect=async directory=>{for(const file of await readdir(directory,{withFileTypes:true})){const filename=join(directory,file.name);if(file.isDirectory())await collect(filename);else if(/licen[cs]e|copying|notice/i.test(file.name)){const text=await readFile(filename,'utf8');notices+=`\n--- ${filename} ---\n${text}\n`;}}};
    await collect(join(path,'lib'));
  }
}
await mkdir('public/notices',{recursive:true});await writeFile('public/notices/THIRD_PARTY_NOTICES.txt',notices.trimEnd()+'\n');
console.log('Runtime third-party notices collected.');
