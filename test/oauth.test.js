import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, stat, chmod, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { ConnectionStore } from '../src/store.js';
import { OAuth, ISSUER, PLAN_SCOPE, newAttempt, authorizationUrl, validateCallback } from '../src/oauth.js';
import { publicError, providerError } from '../src/errors.js';

const clientId = 'oaiapp_test_only'; const now = 1_800_000_000_000;
const { privateKey, publicKey } = await generateKeyPair('RS256');
const publicJwk = { ...await exportJWK(publicKey), kid: 'test-key', alg: 'RS256', use: 'sig' };
const identity = (claims = {}, audience = clientId) => new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'test-key' }).setIssuer(ISSUER).setAudience(audience).setSubject('synthetic-user').setIssuedAt(Math.floor(now / 1000)).setExpirationTime(Math.floor(now / 1000) + 300).sign(privateKey);
const response = (data, status = 200) => Response.json(data, { status });
function provider(tokenHandler = () => { throw new Error('Unexpected token request'); }, { jwksAvailable = () => true } = {}) {
  return async (url, options = {}) => {
    if (String(url).endsWith('/.well-known/openid-configuration')) return response({ issuer: ISSUER, jwks_uri: `${ISSUER}/test-jwks`, revocation_endpoint: `${ISSUER}/test-revoke` });
    if (String(url).endsWith('/test-jwks')) return jwksAvailable() ? response({ keys: [publicJwk] }) : response({}, 503);
    if (String(url).endsWith('/oauth/token')) return tokenHandler(options.body);
    if (String(url).endsWith('/test-revoke')) return new Response('', { status: 200 });
    throw new Error('Unexpected URL');
  };
}
async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'studio-auth-test-')); t.after(() => rm(directory, { recursive: true, force: true })); return new ConnectionStore(directory);
}
async function record(tokens = {}) {
  return { version: 1, app: 'learning-studio', clientId, issuer: ISSUER, subject: 'synthetic-user', status: 'connected', scopes: [PLAN_SCOPE, 'offline_access'], tokens: { accessToken: 'test-access', refreshToken: 'test-refresh', idToken: await identity(), expiresAt: now + 3600_000, ...tokens } };
}

test('PKCE, callback URI and returning registration are bound to the attempt', () => {
  const attempt = newAttempt({ hostId: 'urn:uuid:test', redirectUri: 'http://127.0.0.1:1455/auth/callback', now });
  const url = new URL(authorizationUrl(attempt));
  assert.equal(url.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(url.searchParams.get('agent_name_hint'), 'Learning Studio');
  assert.equal(url.searchParams.get('code_challenge'), attempt.challenge);
  assert.notEqual(attempt.verifier, attempt.challenge);
  assert.equal(url.searchParams.get('resource'), 'https://api.openai.com/v1');
  assert.throws(() => newAttempt({ hostId: 'test', redirectUri: 'http://localhost:1455/auth/callback' }));
  const returning = newAttempt({ hostId: 'test', redirectUri: attempt.redirectUri, record: { clientId, identityToken: 'test-hint' }, now });
  const reauth = new URL(authorizationUrl(returning));
  assert.equal(reauth.searchParams.get('client_id'), clientId); assert.equal(reauth.searchParams.has('agent_name_hint'), false);
  assert.equal(reauth.searchParams.get('id_token_hint'), 'test-hint');
  const callback = new URLSearchParams({ state: attempt.state, code: 'code', client_id: clientId });
  assert.deepEqual(validateCallback(callback, attempt, now), { code: 'code', clientId });
  for (const change of [p => p.set('state', 'wrong'), p => p.append('state', attempt.state), p => p.delete('client_id'), p => p.set('client_id', 'dynamic_agent_client')]) {
    const invalid = new URLSearchParams(callback); change(invalid); assert.throws(() => validateCallback(invalid, attempt, now));
  }
  assert.throws(() => validateCallback(new URLSearchParams({ state: returning.state, code: 'c', client_id: 'oaiapp_different' }), returning, now));
  assert.throws(() => validateCallback(callback, attempt, now + 700_000), { code: 'signin_expired' });
  assert.throws(() => validateCallback(new URLSearchParams({ state: attempt.state, error: 'access_denied' }), attempt, now), { code: 'access_denied' });
});

test('real signed ID tokens enforce audience, issuer, nonce, expiry and selected identity', async () => {
  const oauth = new OAuth({ now: () => now, fetcher: provider() });
  const valid = await identity({ nonce: 'nonce' });
  assert.deepEqual(await oauth.verifyIdentity(valid, clientId, { nonce: 'nonce' }), { issuer: ISSUER, subject: 'synthetic-user' });
  await assert.rejects(oauth.verifyIdentity(valid, clientId, { nonce: 'other' }), { code: 'invalid_identity' });
  await assert.rejects(oauth.verifyIdentity(valid, 'oaiapp_other'), { code: 'invalid_identity' });
  await assert.rejects(oauth.verifyIdentity(valid, clientId, { subject: 'different' }), { code: 'invalid_identity' });
  const expired = new OAuth({ now: () => now + 600_000, fetcher: provider() });
  await assert.rejects(expired.verifyIdentity(valid, clientId), { code: 'invalid_identity' });
  await assert.rejects(oauth.verifyIdentity(valid.slice(0, -5) + 'wrong', clientId), { code: 'invalid_identity' });
});

test('registration is retained after failed code exchange, without saving an unverified identity', async t => {
  const store = await setup(t); const oauth = new OAuth({ now: () => now, fetcher: provider(() => response({ error: 'invalid_grant', message: 'do not echo private input' }, 400)) });
  const attempt = newAttempt({ hostId: 'test', redirectUri: 'http://127.0.0.1:1455/auth/callback', now });
  await store.locked(async locked => {
    await assert.rejects(oauth.finishSignIn(locked, attempt, { code: 'secret-code', clientId }), { code: 'reauth_required' });
    assert.equal((await locked.read()).clientId, clientId); assert.equal((await locked.read()).tokens, undefined);
  });
});

test('identity-only consent stays disconnected from inference', async t => {
  const store = await setup(t); let attempt;
  const oauth = new OAuth({ now: () => now, fetcher: provider(async () => response({ id_token: await identity({ nonce: attempt.nonce }), scope: 'openid email profile' })) });
  attempt = newAttempt({ hostId: 'test', redirectUri: 'http://127.0.0.1:1455/auth/callback', now });
  await store.locked(async locked => {
    const connection = await oauth.finishSignIn(locked, attempt, { code: 'test-code', clientId });
    assert.equal(connection.status, 'identity_only');
    await assert.rejects(oauth.access(locked), { code: 'plan_permission_required' });
  });
});

test('refresh is serialized, retains omitted scope and keeps the host identity stable', async t => {
  const store = await setup(t); let refreshes = 0;
  const oauth = new OAuth({ now: () => now, fetcher: provider(body => {
    assert.equal(body.get('client_id'), clientId); assert.equal(body.has('scope'), false); refreshes++;
    return response({ access_token: 'test-access-rotated', refresh_token: 'test-refresh-rotated', token_type: 'Bearer', expires_in: 3600 });
  }) });
  await store.locked(async locked => {
    await locked.write(await record({ expiresAt: now + 100 })); const host = await locked.hostId();
    await assert.rejects(store.locked(() => {}), { code: 'connection_busy' });
    const first = await oauth.access(locked); const second = await oauth.access(locked);
    assert.equal(first.tokens.refreshToken, 'test-refresh-rotated'); assert.equal(second.tokens.refreshToken, first.tokens.refreshToken);
    assert.equal(refreshes, 1); assert.equal(await locked.hostId(), host);
    assert.equal((await locked.read()).pendingRefresh, undefined);
  });
  assert.equal((await stat(store.filename)).mode & 0o777, 0o600);
  assert.equal((await stat(store.directory)).mode & 0o777, 0o700);
});

test('rotated credentials survive a JWKS outage and recover without a second refresh', async t => {
  const store = await setup(t); let available = false; let refreshes = 0;
  const oauth = new OAuth({ now: () => now, fetcher: provider(async () => { refreshes++; return response({ access_token: 'rotated-access', refresh_token: 'rotated-refresh', id_token: await identity(), scope: PLAN_SCOPE, token_type: 'Bearer', expires_in: 3600 }); }, { jwksAvailable: () => available }) });
  await store.locked(async locked => {
    await locked.write(await record({ expiresAt: now + 100 }));
    await assert.rejects(oauth.access(locked), { code: 'identity_unavailable' });
    assert.equal((await locked.read()).pendingRefresh.tokens.refreshToken, 'rotated-refresh');
    available = true;
    const recovered = await oauth.access(locked);
    assert.equal(recovered.tokens.refreshToken, 'rotated-refresh'); assert.equal(refreshes, 1);
  });
});

test('credential import verifies identity and never overwrites the VM host ID', async t => {
  const store = await setup(t); const oauth = new OAuth({ now: () => now, fetcher: provider() });
  await store.locked(async locked => {
    const host = await locked.hostId(); const incoming = { ...await record(), hostId: 'laptop-id' };
    await oauth.importConnection(locked, incoming);
    assert.equal(await locked.hostId(), host); assert.equal((await locked.read()).hostId, undefined);
    await assert.rejects(oauth.importConnection(locked, { ...incoming, clientId: 'oaiapp_different' }), { code: 'different_connection' });
  });
});

test('unsafe files, symlinks and arbitrary provider messages are rejected or redacted', async t => {
  const store = await setup(t); await store.locked(locked => record().then(value => locked.write(value)));
  await chmod(store.filename, 0o644); await assert.rejects(store.read(), { code: 'storage_invalid' }); await chmod(store.filename, 0o600);
  const bytes = await readFile(store.filename); await rm(store.filename); await symlink(join(store.directory, 'host.json'), store.filename);
  await assert.rejects(store.read(), { code: 'storage_invalid' }); assert.ok(bytes.length > 0);
  const secret = 'synthetic-private-value';
  assert.equal(JSON.stringify(publicError(new Error(secret))).includes(secret), false);
  assert.equal(JSON.stringify(publicError(providerError({ error: { code: secret, message: secret } }, 503))).includes(secret), false);
  for (const [code, expected] of [['usage_limit_exceeded', 'usage_limit_exceeded'], ['unsupported_capability', 'unsupported_capability'], ['invalid_grant', 'reauth_required']]) assert.equal(providerError({ error: { code } }).code, expected);
});
