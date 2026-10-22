import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CodexClient, CLIENT, childEnvironment, codexArguments } from '../src/codex.js';

async function client(t, mode) {
  const process = spawn(globalThis.process.execPath, [fileURLToPath(new URL('../fixtures/fake-codex.mjs', import.meta.url)), mode], { stdio: ['pipe', 'pipe', 'pipe'] });
  const result = new CodexClient(process, { rpcTimeoutMs: 2000 }); t.after(() => result.close());
  await result.request('initialize', { clientInfo: CLIENT }); result.notify('initialized', {});
  return result;
}
const options = { threadId: 'thread-test', input: [{ type: 'text', text: 'test' }], timeoutMs: 2000 };

test('JSONL buffering, initialization, completed turn and process restart resume', async t => {
  const first = await client(t, 'complete'); const thread = await first.startThread('test-model', 'test instructions');
  const output = await first.runTurn({ ...options, threadId: thread }); assert.equal(output.text, 'finished');
  assert.equal(output.items.length, 1); await first.close();
  const second = await client(t, 'complete'); assert.equal(await second.resumeThread(thread), thread);
  assert.equal((await second.runTurn(options)).text, 'finished');
});
test('terminal notification before turn/start acknowledgement is not lost', async t => {
  const peer = await client(t, 'early'); assert.equal((await peer.runTurn(options)).text, 'finished');
});
test('partial text followed by failure never becomes a completed guide', async t => {
  const peer = await client(t, 'failed'); await assert.rejects(peer.runTurn(options), { code: 'usage_limit_exceeded' });
});
test('disconnect and invalid JSON fail without exposing stdout or partial output', async t => {
  for (const mode of ['disconnect', 'invalid-json']) {
    const peer = await client(t, mode); await assert.rejects(peer.runTurn(options), { code: 'protocol_error' });
  }
});
test('cancellation before the turn acknowledgement interrupts the resulting turn', async t => {
  const peer = await client(t, 'delayed-ack'); const controller = new AbortController();
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(peer.runTurn({ ...options, signal: controller.signal }), { code: 'generation_cancelled' });
});
test('generation deadline interrupts the running turn', async t => {
  const peer = await client(t, 'timeout'); await assert.rejects(peer.runTurn({ ...options, timeoutMs: 40 }), { code: 'generation_timeout' });
});
test('unexpected tool/approval requests are rejected', async t => {
  const peer = await client(t, 'tool-request'); assert.equal((await peer.runTurn(options)).text, 'finished');
});
test('child uses the plan provider and inherits no API key or cloud credentials', async () => {
  const env = childEnvironment('synthetic-plan-token');
  assert.equal(env.ACCESS_TOKEN, 'synthetic-plan-token'); assert.equal(env.OPENAI_API_KEY, undefined); assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined);
  const args = await codexArguments('/tmp/studio-test-state');
  assert.ok(args.includes('model_provider="openai_chatgpt_plan"'));
  assert.ok(args.includes('model_providers.openai_chatgpt_plan.requires_openai_auth=false'));
  assert.ok(args.includes('hooks')); assert.ok(args.includes('shell_tool')); assert.ok(args.includes('plugins'));
  assert.ok(args.includes('web_search="disabled"'));
  assert.equal(args.join(' ').includes('synthetic-plan-token'), false);
});


test('research permits Codex web-tool orchestration while command and integration tools stay disabled',async()=>{
  const args=await codexArguments('/tmp/studio-research-state',{research:true});
  assert.ok(args.some((value,i)=>value==='code_mode_host'&&args[i-1]==='--enable'));
  for(const feature of ['shell_tool','shell_snapshot','apps','plugins','hooks','multi_agent'])assert.ok(args.some((value,i)=>value===feature&&args[i-1]==='--disable'));
  assert.ok(args.includes('sandbox_mode="read-only"'));assert.ok(args.includes('approval_policy="never"'));
  const help=await codexArguments('/tmp/studio-help-state',{research:false});assert.ok(help.some((value,i)=>value==='code_mode_host'&&help[i-1]==='--disable'));assert.ok(help.includes('web_search="disabled"'));
});
