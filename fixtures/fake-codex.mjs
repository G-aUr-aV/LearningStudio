// Synthetic protocol peer. This fixture never contacts a model or reads credentials.
import { createInterface } from 'node:readline';
const mode = process.argv[2] ?? 'complete'; let sequence = 0; let active;
const send = message => process.stdout.write(JSON.stringify(message) + '\n');
const event = (method, params) => send({ method, params });
const item = { id: 'message-1', type: 'agentMessage', phase: 'final_answer', text: 'finished' };
function complete(status = 'completed') {
  event('item/completed', { threadId: 'thread-test', turnId: active, item });
  event('turn/completed', { threadId: 'thread-test', turn: { id: active, status, items: [item], ...(status === 'failed' ? { error: { codexErrorInfo: 'usageLimitExceeded' } } : {}) } });
}
createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  if (request.method === 'initialize') { send({ id: request.id, result: { userAgent: 'test' } }); return; }
  if (request.method === 'initialized') return;
  if (request.method === 'thread/start' || request.method === 'thread/resume') { send({ id: request.id, result: { thread: { id: 'thread-test' } } }); return; }
  if (request.method === 'turn/interrupt') { send({ id: request.id, result: {} }); complete('interrupted'); return; }
  if (request.method === 'turn/start') {
    active = `turn-${++sequence}`;
    const acknowledge = () => send({ id: request.id, result: { turn: { id: active, status: 'inProgress' } } });
    if (mode === 'early') { complete(); acknowledge(); return; }
    if (mode === 'delayed-ack') { setTimeout(acknowledge, 50); return; }
    acknowledge();
    event('item/agentMessage/delta', { threadId: 'thread-test', turnId: active, itemId: item.id, delta: 'partial output' });
    if (mode === 'disconnect') { process.exit(0); return; }
    if (mode === 'cancel' || mode === 'timeout') return;
    if (mode === 'invalid-json') { process.stdout.write('unstructured stdout\n'); return; }
    if (mode === 'tool-request') { send({ id: 'tool-1', method: 'item/commandExecution/requestApproval', params: { threadId: 'thread-test' } }); return; }
    setTimeout(() => complete(mode === 'failed' ? 'failed' : 'completed'), 10); return;
  }
  if (request.id === 'tool-1') {
    if (!request.error) process.exit(2);
    complete();
  }
});
