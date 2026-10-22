import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConnectionStore } from '../src/store.js';
import { prepareVm, transferConnection } from '../src/transfer.js';
import { OAuth, PLAN_SCOPE } from '../src/oauth.js';

const registration = { version: 1, app: 'learning-studio', status: 'connected', clientId: 'oaiapp_synthetic', subject: 'synthetic-user', issuer: 'https://auth.openai.com', scopes: [PLAN_SCOPE], tokens: { accessToken: 'test-access', refreshToken: 'test-refresh', idToken: 'test-id', expiresAt: Date.now() + 3600_000 } };
function sshPeer({ acknowledge = true, received }) {
  return (command, args) => {
    assert.equal(command, 'ssh'); assert.ok(args.includes('--')); assert.equal(args.join(' ').includes(registration.tokens.refreshToken), false);
    const child = new EventEmitter(); child.stdout = new PassThrough(); child.kill = () => {};
    let body = '';
    child.stdin = new Writable({ write(chunk, _encoding, callback) { body += chunk; callback(); } });
    child.stdin.on('finish', () => {
      const value = JSON.parse(body); received(value);
      child.stdout.end(JSON.stringify({ connected: true, transferId: acknowledge ? value.transferId : 'wrong-transfer' })); child.emit('exit', 0);
    });
    return child;
  };
}
test('SSH transfer uses stdin and removes local tokens only after matching VM acknowledgement', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-transfer-test-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new ConnectionStore(directory); const received = [];
  await store.locked(async locked => {
    await locked.write(registration); const host = await locked.hostId();
    await assert.rejects(transferConnection({ store: locked, destination: 'owner-vm', spawnSsh: sshPeer({ acknowledge: false, received: data => received.push(data) }) }), { code: 'transfer_failed' });
    const pending = await locked.read(); assert.equal(pending.tokens.refreshToken, 'test-refresh');
    await assert.rejects(new OAuth().access(locked), { code: 'transfer_pending' });
    await transferConnection({ store: locked, destination: 'owner-vm', spawnSsh: sshPeer({ received: data => received.push(data) }) });
    assert.equal(received[0].transferId, received[1].transferId);
    assert.equal((await locked.read()).tokens, undefined); assert.equal((await locked.read()).status, 'transferred'); assert.equal(await locked.hostId(), host);
  });
});
test('retrying a confirmed transfer preserves credentials already rotated on the VM', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-import-test-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new ConnectionStore(directory); const oauth = new OAuth(); oauth.verifyIdentity = async () => ({ subject: registration.subject });
  await store.locked(async locked => {
    await oauth.importConnection(locked, registration, 'same-transfer');
    const vm = await locked.read(); await locked.write({ ...vm, tokens: { ...vm.tokens, refreshToken: 'rotated-on-vm' } });
    await oauth.importConnection(locked, registration, 'same-transfer');
    assert.equal((await locked.read()).tokens.refreshToken, 'rotated-on-vm');
  });
});

test('VM preparation accepts host and registration metadata while rejecting credentials', async () => {
  const hostId = 'urn:uuid:12345678-1234-4234-8234-123456789abc';
  const peer = result => () => {
    const child = new EventEmitter(); child.stdout = new PassThrough(); child.kill = () => {};
    queueMicrotask(() => { child.stdout.end(JSON.stringify(result)); child.emit('exit', 0); }); return child;
  };
  const metadata = { hostId, registration: { clientId: registration.clientId } };
  assert.deepEqual(await prepareVm({ destination: 'owner-vm', spawnSsh: peer(metadata) }), metadata);
  await assert.rejects(prepareVm({ destination: 'owner-vm', spawnSsh: peer({ hostId, registration }) }), { code: 'transfer_failed' });
  await assert.rejects(prepareVm({ destination: '-oBadOption' }), { code: 'invalid_arguments' });
});
