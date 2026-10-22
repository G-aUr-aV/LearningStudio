import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { StudioError } from './errors.js';

const quote = value => `'${String(value).replace(/'/g, "'\\''")}'`;
function validateDestination(destination, remoteRepo) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.@:-]{0,200}$/.test(destination ?? '') || !remoteRepo.startsWith('/') || /[\0\r\n]/.test(remoteRepo)) throw new StudioError('invalid_arguments');
}
export async function prepareVm({ destination, remoteRepo = '/home/ubuntu/workspace/repos/LearningStudio', spawnSsh = spawn }) {
  validateDestination(destination, remoteRepo);
  const command = `node ${quote(`${remoteRepo}/src/cli.js`)} connection prepare`;
  return new Promise((resolve, reject) => {
    const child = spawnSsh('ssh', ['-T', '-o', 'ConnectTimeout=20', '--', destination, command], { shell: false, stdio: ['ignore', 'pipe', 'inherit'] });
    let output = ''; let finished = false;
    const fail = () => { if (finished) return; finished = true; clearTimeout(timer); reject(new StudioError('transfer_failed')); };
    const timer = setTimeout(() => { child.kill(); fail(); }, 120_000);
    child.once('error', fail); child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { output += chunk; if (output.length > 4096) { child.kill(); fail(); } });
    child.once('exit', code => {
      if (finished) return;
      try {
        const result = JSON.parse(output);
        if (code !== 0 || !/^urn:uuid:[0-9a-f-]{36}$/.test(result.hostId ?? '')) throw new Error();
        if (result.registration && (!/^oaiapp_[A-Za-z0-9_-]{1,200}$/.test(result.registration.clientId ?? '') || result.registration.tokens || result.registration.identityToken)) throw new Error();
        finished = true; clearTimeout(timer); resolve(result);
      } catch { fail(); }
    });
  });
}
export async function transferConnection({ store, destination, remoteRepo = '/home/ubuntu/workspace/repos/LearningStudio', spawnSsh = spawn }) {
  validateDestination(destination, remoteRepo);
  const record = await store.read();
  if (!record || record.status !== 'connected' || record.pendingRefresh) throw new StudioError('connection_required');
  if (record.pendingTransfer && (record.pendingTransfer.destination !== destination || record.pendingTransfer.remoteRepo !== remoteRepo)) throw new StudioError('transfer_pending');
  const transferId = record.pendingTransfer?.id ?? randomUUID();
  await store.write({ ...record, pendingTransfer: { id: transferId, destination, remoteRepo } });
  const command = `node ${quote(`${remoteRepo}/src/cli.js`)} connection import --stdin`;
  const confirmed = await new Promise(resolve => {
    const child = spawnSsh('ssh', ['-T', '-o', 'ConnectTimeout=20', '--', destination, command], { shell: false, stdio: ['pipe', 'pipe', 'inherit'] });
    let output = ''; let settled = false;
    const finish = value => { if (settled) return; settled = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => { child.kill(); finish(false); }, 120_000);
    child.stdout.setEncoding('utf8'); child.stdout.on('data', chunk => { output += chunk; if (output.length > 4096) { child.kill(); finish(false); } });
    child.stdin.on('error', () => finish(false)); child.once('error', () => finish(false));
    child.once('exit', code => { try { const ack = JSON.parse(output); finish(code === 0 && ack.connected === true && ack.transferId === transferId); } catch { finish(false); } });
    // Credentials travel only over SSH stdin, never arguments, terminal output or chat.
    child.stdin.end(JSON.stringify({ record, transferId }));
  });
  if (!confirmed) throw new StudioError('transfer_failed');
  const clean = { version: 1, app: 'learning-studio', status: 'transferred', clientId: record.clientId, subject: record.subject, issuer: record.issuer, scopes: [], savedAt: Date.now() };
  await store.write(clean); return { transferred: true };
}
