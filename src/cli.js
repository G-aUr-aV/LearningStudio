import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { ConnectionStore, configDirectory, dataDirectory } from './store.js';
import { OAuth, PLAN_SCOPE } from './oauth.js';
import { connect, reportFailure } from './helper.js';
import { listModels } from './models.js';
import { runProbe } from './probe.js';
import { CODEX_VERSION } from './codex.js';
import { StudioError } from './errors.js';

const help = `Learning Studio connection and backend checks — ChatGPT subscription, no API key

npm run doctor
npm run connection -- init
npm run connection -- status
npm run connect                         # run on the computer with your browser
npm run models
npm run probe -- --topic "Why do seasons happen?"
npm run probe -- --topic "Explain these notes" --file fixtures/sample-notes.md
npm run probe -- --topic "Why do seasons happen?" --research --lifecycle
npm run connection -- signout

VM sign-in uses the bundled local helper; see docs/connection-setup.md.
Probe inputs, reports and generated JSON remain in private application data.
This is the backend integration check, not the full learning workspace.`;

function verifyRuntime() {
  const output = spawnSync('codex', ['--version'], { encoding: 'utf8', timeout: 10_000 });
  const version = output.stdout?.trim().match(/^codex-cli ([0-9.]+)$/)?.[1];
  if (version !== CODEX_VERSION) throw new StudioError('codex_unavailable');
  return version;
}
async function readStdin() {
  let body = ''; for await (const chunk of process.stdin) { body += chunk; if (body.length > 256_000) throw new StudioError('storage_invalid'); }
  try { return JSON.parse(body); } catch { throw new StudioError('storage_invalid'); }
}

export async function main(args = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { topic: { type: 'string' }, file: { type: 'string', multiple: true }, model: { type: 'string' }, research: { type: 'boolean' }, lifecycle: { type: 'boolean' }, stdin: { type: 'boolean' }, vm: { type: 'string' }, 'remote-repo': { type: 'string' }, 'no-open': { type: 'boolean' }, reconnect: { type: 'boolean' } } });
  const [command = 'help', action = 'status'] = positionals;
  const store = new ConnectionStore(); const oauth = new OAuth();
  if (command === 'help') { console.log(help); return; }
  if (command === 'connect') { await connect({ store, oauth, vm: values.vm, remoteRepo: values['remote-repo'], noOpen: values['no-open'], reconnect: values.reconnect }); return; }
  if (command === 'doctor') {
    const version = verifyRuntime(); const pdf = spawnSync('pdftotext', ['-v'], { timeout: 10_000, stdio: 'ignore' });
    const ocr=spawnSync('tesseract',['--version'],{timeout:10000,stdio:'ignore'});const python=spawnSync('python3',['--version'],{timeout:10000,stdio:'ignore'});
    console.log(JSON.stringify({ node: process.version, codex: version, englishOcrTool:ocr.status===0, officeExtractionTool:python.status===0, pdfTextExtraction: pdf.status === 0, connectionDirectory: configDirectory(), dataDirectory: dataDirectory(), inferenceCheckedByThisCommand: false }, null, 2)); return;
  }
  if (command === 'connection') {
    if (action === 'import') {
      if (!values.stdin) throw new StudioError('invalid_arguments');
      const input = await readStdin();
      if (typeof input.transferId !== 'string' || !/^[0-9a-f-]{36}$/.test(input.transferId)) throw new StudioError('storage_invalid');
      await store.locked(locked => oauth.importConnection(locked, input.record, input.transferId));
      console.log(JSON.stringify({ connected: true, transferId: input.transferId })); return;
    }
    await store.locked(async locked => {
      if (action === 'init') { await locked.hostId(); console.log('Learning Studio VM host identity is ready.'); return; }
      if (action === 'prepare') {
        const hostId = await locked.hostId(); const prior = await locked.read();
        const registration = prior ? { version: 1, app: 'learning-studio', status: 'registered', clientId: prior.clientId, subject: prior.subject, issuer: prior.issuer, scopes: [] } : null;
        console.log(JSON.stringify({ hostId, registration })); return;
      }
      if (action === 'signout') { const result = await oauth.signOut(locked); console.log(result.revoked ? 'Signed out. Remote revocation confirmed or no renewable session was present.' : new StudioError('revocation_unconfirmed').message); return; }
      if (action !== 'status') throw new StudioError('invalid_arguments');
      const record = await locked.read();
      console.log(JSON.stringify({ status: record?.status ?? 'not-connected', planUsageGranted: record?.scopes.includes(PLAN_SCOPE) ?? false, inferenceCheckedByThisCommand: false }, null, 2));
    }); return;
  }
  if (command === 'models') { await store.locked(async locked => console.log(JSON.stringify(await listModels(await oauth.access(locked)), null, 2))); return; }
  if (command === 'probe') {
    verifyRuntime();
    const controller = new AbortController(); const stop = () => controller.abort();
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    let last = '';
    try {
      const result = await runProbe({ store, oauth, topic: values.topic ?? 'Why do seasons happen?', files: values.file, model: values.model, research: values.research, lifecycle: values.lifecycle, signal: controller.signal, onProgress: stage => { if (stage !== last) { console.log(`Progress: ${stage}`); last = stage; } } });
      console.log(JSON.stringify(result, null, 2));
    } finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
    return;
  }
  throw new StudioError('invalid_arguments');
}

main().catch(reportFailure);
