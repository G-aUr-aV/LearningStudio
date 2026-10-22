import {join} from 'node:path';
import {homedir} from 'node:os';
import {Access} from './app/access.js';
const [command,value]=process.argv.slice(2);
if(!((command==='approve'&&/^\d{8}$/.test(value??''))||(command==='reset'&&value==='--confirm'))){console.error('Usage: node src/access-cli.js approve EIGHT_DIGIT_CODE | reset --confirm');process.exitCode=1;}
else{
  const access=await Access.open(process.env.STUDIO_ACCESS_DIR??join(homedir(),'.config','learning-studio','access'));
  try{
    if(command==='approve'){access.approve(value);console.log('That browser may now create the owner passphrase. Approval expires with the pairing request.');}
    else{access.db.exec('BEGIN IMMEDIATE; DELETE FROM owner; DELETE FROM sessions; DELETE FROM pairings; COMMIT;');console.log('Library access reset. Pair and approve the owner browser again. Guides and ChatGPT credentials are unchanged.');}
  }catch(error){console.error(error.message);process.exitCode=1;}finally{access.close();}
}
