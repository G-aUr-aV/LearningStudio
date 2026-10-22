import { parseArgs } from 'node:util';
import { ConnectionStore } from './store.js';
import { OAuth, PLAN_SCOPE } from './oauth.js';
import { openBrowser, startConnection } from './connect.js';
import { prepareVm, transferConnection } from './transfer.js';
import { publicError, StudioError } from './errors.js';

export async function connect({ store = new ConnectionStore(), oauth = new OAuth(), vm, remoteRepo, noOpen = false, port = 0, reconnect = false } = {}) {
  return store.locked(async locked => {
    const existing = await locked.read();
    if (vm && !reconnect && existing?.status === 'connected' && existing.scopes.includes(PLAN_SCOPE)) {
      await transferConnection({ store: locked, destination: vm, remoteRepo });
      console.log('Learning Studio is connected on the VM. The VM owns renewal.'); return { connected: true, location: 'vm' };
    }
    const remote = vm ? await prepareVm({ destination: vm, remoteRepo }) : undefined;
    const server = await startConnection({ store: locked, oauth, port, hostId: remote?.hostId, registration: remote?.registration ?? existing });
    const controller = new AbortController();
    const stop = () => { controller.abort(); void server.close(); };
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    try {
      console.log(`Open ${server.url} in a browser on THIS computer, then choose Continue with ChatGPT.`);
      if (!noOpen) await openBrowser(server.url);
      const record = await Promise.race([server.done, new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(new StudioError('generation_cancelled')), { once: true }))]);
      if (!record.scopes.includes(PLAN_SCOPE)) throw new StudioError('plan_permission_required');
      if (vm) {
        await transferConnection({ store: locked, destination: vm, remoteRepo });
        console.log('Learning Studio is connected on the VM. This helper has removed its local tokens; the VM owns renewal.');
      } else console.log('Learning Studio is connected on this computer. ChatGPT plan usage is enabled.');
      return { connected: true, location: vm ? 'vm' : 'local' };
    } finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); await server.close(); }
  });
}

export async function helperMain(args = process.argv.slice(2)) {
  const { values } = parseArgs({ args, options: { vm: { type: 'string' }, 'remote-repo': { type: 'string' }, 'no-open': { type: 'boolean' }, reconnect: { type: 'boolean' }, help: { type: 'boolean' } } });
  if (values.help) { console.log('node learning-studio-connect.mjs [--vm SSH_HOST] [--remote-repo /absolute/repo/path] [--no-open] [--reconnect]\nRun on the computer with your browser. Uses Node.js 22.12+ and SSH. No API key is needed.'); return; }
  await connect({ vm: values.vm, remoteRepo: values['remote-repo'], noOpen: values['no-open'], reconnect: values.reconnect });
}

export function reportFailure(error) { const safe = publicError(error); console.error(`${safe.code}: ${safe.message}`); process.exitCode = 1; }
