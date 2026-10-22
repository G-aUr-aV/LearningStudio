import { readFile, writeFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { preparePrivateDirectory } from '../store.js';
import { validateImage } from './ingestion.js';
import { AppError } from './errors.js';
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export class Assets {
  static async open(directory){await preparePrivateDirectory(directory);return new Assets(directory);}
  constructor(directory){this.directory=directory;}
  path(hash){if(!/^[a-f0-9]{64}$/.test(hash))throw new AppError('package_invalid');return join(this.directory,hash);}
  async put(bytes,{image=true}={}){
    if(!bytes.length||bytes.length>8*1024*1024)throw new AppError('request_too_large',413);
    const info=image?await validateImage(bytes):{};const hash=digest(bytes);const path=this.path(hash);
    try{await writeFile(path,bytes,{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')throw error;const prior=await lstat(path);if(!prior.isFile()||prior.isSymbolicLink())throw new AppError('package_invalid');}
    return {sha256:hash,...info};
  }
  async get(hash){const path=this.path(hash);const info=await lstat(path).catch(()=>{throw new AppError('package_asset_missing');});if(!info.isFile()||info.isSymbolicLink()||info.size>8*1024*1024)throw new AppError('package_asset_missing');const bytes=await readFile(path);if(digest(bytes)!==hash)throw new AppError('package_asset_missing');return bytes;}
}
