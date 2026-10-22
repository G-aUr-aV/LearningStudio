import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ManagedCodexConnection } from '../src/app/connection.js';
import { childEnvironment, codexArguments } from '../src/codex.js';
import { createStudio } from '../src/server.js';

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'studio-managed-test-'));
  const peers = [], calls = []; let account = null;
  const createClient = async config => {
    const peer = { config, closed: false, listeners: new Set(), async request(method, params) {
      calls.push({ method, params });
      if (method === 'account/read') return { account, requiresOpenaiAuth: true, privateFixture: 'NEVER_RETURN_THIS' };
      if (method === 'account/login/start') {
        const result = { type: 'chatgptDeviceCode', loginId: 'fixture-login', userCode: 'ABCD-1234', verificationUrl: options.url ?? 'https://auth.openai.com/codex/device' };
        if (options.early) { account = { type: 'chatgpt', email: 'private-fixture@example.com', planType: 'plus' }; peer.emit({ method: 'account/login/completed', params: { loginId: result.loginId, success: true } }); }
        return result;
      }
      if (method === 'account/login/cancel') return { status: 'canceled' };
      if (method === 'account/logout') { account = null; return {}; }
      if (method === 'model/list') return params.cursor ? { data: [{ model: 'native-default', isDefault: true }], nextCursor: null } : { data: [{ model: 'visible-first', isDefault: false }, { model: 'hidden-model', hidden: true }], nextCursor: 'second-page' };
      throw new Error('Unexpected synthetic request');
    }, emit(message) { for (const listener of this.listeners) listener(message); }, async close() { this.closed = true; this.emit({ method: '__closed' }); } };
    peers.push(peer); return peer;
  };
  const connection = new ManagedCodexConnection({ codexHome: join(directory, 'app-codex'), createClient, ...options });
  t.after(async () => { await connection.close(); await rm(directory, { recursive: true, force: true }); });
  return { directory, connection, peers, calls, approve() { account = { type: 'chatgpt', email: 'private-fixture@example.com', planType: 'plus' }; peers.at(-1).emit({ method: 'account/login/completed', params: { loginId: 'fixture-login', success: true } }); } };
}

test('native Codex mode requires its own home, native provider and no supplied credential', async t => {
  const { directory } = await fixture(t);
  await assert.rejects(codexArguments(directory, { authMode: 'managed' }), { code: 'storage_invalid' });
  const home = join(directory, 'isolated-home');
  const args = await codexArguments(directory, { authMode: 'managed', codexHome: home, research: true });
  assert.ok(args.includes('model_provider="openai"')); assert.ok(args.includes('forced_login_method="chatgpt"')); assert.ok(args.includes('cli_auth_credentials_store="file"')); assert.ok(args.includes('web_search="live"'));
  assert.equal(args.join(' ').includes('openai_chatgpt_plan'), false); assert.equal(args.join(' ').includes('ACCESS_TOKEN'), false);
  const env = childEnvironment(undefined, { codexHome: home }); assert.equal(env.CODEX_HOME, home); assert.equal(env.ACCESS_TOKEN, undefined); assert.equal(env.OPENAI_API_KEY, undefined); assert.equal(env.AWS_ACCESS_KEY_ID, undefined);
});

test('device login is idempotent, cancellable and exposes only the official code ceremony', async t => {
  const { connection, calls, peers } = await fixture(t);
  const first = await connection.beginLogin(), second = await connection.beginLogin();
  assert.deepEqual(first, second); assert.equal(first.login.userCode, 'ABCD-1234'); assert.equal(first.login.loginId, undefined);
  assert.equal(calls.filter(c => c.method === 'account/login/start').length, 1);
  peers[0].emit({ method: 'account/login/completed', params: { loginId: 'another-login', success: true } }); assert.ok((await connection.status()).login);
  assert.equal((await connection.cancelLogin()).login, undefined); assert.equal(calls.at(-1).method, 'account/login/cancel');
  assert.equal(JSON.stringify(await connection.status()).includes('NEVER_RETURN_THIS'), false);
});

test('approval before the login acknowledgement is retained, with private account fields stripped', async t => {
  const { connection } = await fixture(t, { early: true });
  await connection.beginLogin(); const status = await connection.status();
  assert.equal(status.status, 'connected'); assert.equal(status.planType, 'plus'); assert.equal(status.login, undefined);
  assert.equal(JSON.stringify(status).includes('email'), false); assert.equal(JSON.stringify(status).includes('NEVER_RETURN_THIS'), false);
  assert.equal((await connection.signout()).status, 'not-connected');
});

test('failed login notifications discard the code and never forward provider text', async t => {
  const { connection, peers } = await fixture(t);
  await connection.beginLogin(); peers[0].emit({ method: 'account/login/completed', params: { loginId: 'fixture-login', success: false, error: 'PRIVATE_PROVIDER_TEXT' } });
  const result = await connection.status(); assert.equal(result.login, undefined); assert.equal(result.status, 'not-connected'); assert.ok(result.error); assert.equal(JSON.stringify(result).includes('PRIVATE_PROVIDER_TEXT'), false);
});

test('untrusted verification addresses fail closed and stop the undisplayed ceremony', async t => {
  const { connection, peers } = await fixture(t, { url: 'https://evil.example/codex/device' });
  await assert.rejects(connection.beginLogin(), { code: 'protocol_error' }); assert.equal(peers[0].closed, true); assert.equal(connection.publicStatus().login, undefined);
});

test('native work uses native model discovery, serializes refresh and protects active work from logout', async t => {
  const { connection, peers, approve, directory } = await fixture(t);
  await connection.beginLogin(); approve(); await connection.status();
  let finish; const wait = new Promise(resolve => { finish = resolve; });
  const operation = connection.use({ directory: join(directory, 'job'), research: true }, async ({ client, model, provider }) => {
    assert.equal(model.slug, 'native-default'); assert.equal(provider, 'codex-chatgpt'); assert.equal(client.config.authMode, 'managed'); assert.equal(client.config.accessToken, undefined); await wait; return 'done';
  });
  for (let i = 0; i < 100 && peers.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal((await connection.status()).busy, true); await assert.rejects(connection.signout(), { code: 'connection_busy' });
  assert.equal(peers[0].closed, true); finish(); assert.equal(await operation, 'done'); assert.equal(peers[1].closed, true);
  assert.equal((await connection.status()).status, 'connected'); assert.equal(peers.length, 3);
});

test('expired device ceremonies are cancelled automatically', async t => {
  const { connection, calls } = await fixture(t, { loginTimeoutMs: 25 }); await connection.beginLogin();
  for (let i = 0; i < 100 && connection.publicStatus().login; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(connection.publicStatus().login, undefined); assert.ok(calls.some(c => c.method === 'account/login/cancel'));
});

test('an app Codex home cannot silently alias another credential directory', async t => {
  const { directory } = await fixture(t); await mkdir(join(directory, 'other-home'), { mode: 0o700 }); await symlink(join(directory, 'other-home'), join(directory, 'alias-home'));
  const connection = new ManagedCodexConnection({ codexHome: join(directory, 'alias-home'), createClient: async () => { throw new Error('must not start'); } });
  await assert.rejects(connection.status(), { code: 'storage_invalid' }); await connection.close();
});

test('connection HTTP endpoints require the same local origin before starting or disconnecting', async t => {
  const { connection, directory, calls } = await fixture(t);
  const studio = await createStudio({ directory: join(directory, 'library'), port: 0, seed: false, connection }); t.after(() => studio.close());
  const hostile = await fetch(studio.url + '/api/connection/start', { method: 'POST', headers: { origin: 'https://evil.example', 'x-studio-request': '1' } }); assert.equal(hostile.status, 403); assert.equal(calls.length, 0);
  const response = await fetch(studio.url + '/api/connection/start', { method: 'POST', headers: { origin: studio.url, 'x-studio-request': '1' } }); assert.equal(response.status, 200); assert.equal((await response.json()).login.userCode, 'ABCD-1234');
  assert.equal(response.headers.get('cache-control'), 'no-store'); assert.equal(JSON.stringify(await (await fetch(studio.url + '/api/bootstrap')).json()).includes('NEVER_RETURN_THIS'), false);
});
