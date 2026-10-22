import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { StudioError, fetchPrivate, providerError, readJsonResponse } from './errors.js';
import { validateRegistration, validateTokens } from './store.js';

export const ISSUER = 'https://auth.openai.com';
export const RESOURCE = 'https://api.openai.com/v1';
export const APP_NAME = 'Learning Studio';
export const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const SCOPES = ['openid', 'profile', 'email', 'offline_access', 'resource.invoke', PLAN_SCOPE];
const random = () => randomBytes(32).toString('base64url');
export const constantEqual = (a, b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function newAttempt({ hostId, redirectUri, record = null, now = Date.now() }) {
  const callback = new URL(redirectUri);
  if (callback.protocol !== 'http:' || callback.hostname !== '127.0.0.1' || callback.pathname !== '/auth/callback' || callback.search || callback.hash || callback.username) throw new StudioError('invalid_arguments');
  const verifier = random();
  return { state: random(), nonce: random(), verifier, challenge: createHash('sha256').update(verifier).digest('base64url'), hostId, redirectUri, record, expiresAt: now + 600_000 };
}
export function authorizationUrl(attempt) {
  const params = new URLSearchParams({ client_id: attempt.record?.clientId ?? 'dynamic_agent_client', ext_agent_host_id: attempt.hostId, response_type: 'code', redirect_uri: attempt.redirectUri, scope: SCOPES.join(' '), resource: RESOURCE, state: attempt.state, nonce: attempt.nonce, code_challenge_method: 'S256', code_challenge: attempt.challenge });
  if (!attempt.record) params.set('agent_name_hint', APP_NAME);
  else if (attempt.record.tokens?.idToken ?? attempt.record.identityToken) params.set('id_token_hint', attempt.record.tokens?.idToken ?? attempt.record.identityToken);
  return `${ISSUER}/api/accounts/authorize?${params}`;
}
export function validateCallback(params, attempt, now = Date.now()) {
  if (params.getAll('state').length !== 1 || !constantEqual(params.get('state'), attempt.state)) throw new StudioError('invalid_callback');
  if (now > attempt.expiresAt) throw new StudioError('signin_expired');
  if (params.has('error')) throw new StudioError(params.get('error') === 'access_denied' ? 'access_denied' : 'registration_incomplete');
  if (params.getAll('code').length !== 1 || !params.get('code') || params.getAll('client_id').length > 1) throw new StudioError('invalid_callback');
  const clientId = params.get('client_id') ?? attempt.record?.clientId;
  if (!/^oaiapp_[A-Za-z0-9_-]{1,200}$/.test(clientId ?? '') || (attempt.record && clientId !== attempt.record.clientId)) throw new StudioError('registration_incomplete');
  return { code: params.get('code'), clientId };
}

export class OAuth {
  constructor({ fetcher = fetch, now = Date.now } = {}) { this.fetcher = fetcher; this.now = now; }
  async discovery() {
    if (this.configuration) return this.configuration;
    const response = await fetchPrivate(`${ISSUER}/.well-known/openid-configuration`, {}, this.fetcher);
    const config = await readJsonResponse(response);
    if (!response.ok || config?.issuer !== ISSUER) throw new StudioError('identity_unavailable');
    for (const key of ['jwks_uri', 'revocation_endpoint']) {
      if (key === 'revocation_endpoint' && !config[key]) continue;
      try { if (new URL(config[key]).origin !== ISSUER || new URL(config[key]).username) throw new Error(); }
      catch { throw new StudioError('identity_unavailable'); }
    }
    this.configuration = config; return config;
  }
  async verifyIdentity(idToken, clientId, { nonce, subject, at } = {}) {
    const config = await this.discovery().catch(() => { throw new StudioError('identity_unavailable'); });
    this.keys ??= createRemoteJWKSet(new URL(config.jwks_uri), {
      timeoutDuration: 15_000,
      [customFetch]: async (url, options) => {
        try {
          const response = await fetchPrivate(url, options, this.fetcher);
          if (!response.ok) throw new Error();
          return response;
        } catch { throw new StudioError('identity_unavailable'); }
      },
    });
    try {
      const { payload } = await jwtVerify(idToken, this.keys, { issuer: ISSUER, audience: clientId, algorithms: ['RS256'], requiredClaims: ['iss', 'aud', 'exp', 'iat', 'sub'], clockTolerance: 5, currentDate: new Date(at ?? this.now()) });
      if (!payload.sub || (subject !== undefined && payload.sub !== subject) || (nonce !== undefined && !constantEqual(payload.nonce, nonce)) ||
          (payload.azp !== undefined && payload.azp !== clientId) || (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== clientId)) throw new Error();
      return { issuer: ISSUER, subject: payload.sub };
    } catch (error) { if (error instanceof StudioError) throw error; throw new StudioError('invalid_identity'); }
  }
  async tokenRequest(parameters) {
    const response = await fetchPrivate(`${ISSUER}/api/accounts/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(parameters) }, this.fetcher);
    const data = await readJsonResponse(response);
    if (!response.ok) throw providerError(data, response.status);
    return data;
  }
  parseTokens(data, previous) {
    if (!previous && typeof data?.scope === 'string' && !data.scope.split(/\s+/).includes(PLAN_SCOPE) && !data.access_token) {
      if (typeof data.id_token !== 'string' || !data.id_token) throw new StudioError('invalid_token_response');
      return { tokens: null, identityToken: data.id_token, scopes: [...new Set(data.scope.split(/\s+/).filter(Boolean))] };
    }
    if (!data || typeof data.token_type !== 'string' || data.token_type.toLowerCase() !== 'bearer' ||
        !Number.isFinite(data.expires_in) || data.expires_in <= 0 || data.expires_in > 31_536_000 ||
        (!previous && typeof data.scope !== 'string')) throw new StudioError('invalid_token_response');
    const tokens = validateTokens({ accessToken: data.access_token, refreshToken: data.refresh_token ?? previous?.tokens.refreshToken, idToken: data.id_token ?? previous?.tokens.idToken, expiresAt: this.now() + Math.floor(data.expires_in * 1000) });
    const scopes = typeof data.scope === 'string' ? [...new Set(data.scope.split(/\s+/).filter(Boolean))] : previous.scopes;
    return { tokens, scopes };
  }
  async finishSignIn(store, attempt, callback) {
    // Save the issued registration before consuming the code. A failed exchange can reuse it.
    const prior = attempt.record;
    const registration = prior ?? { version: 1, app: 'learning-studio', clientId: callback.clientId, status: 'registered', scopes: [] };
    if (!prior) await store.write(registration);
    const data = await this.tokenRequest({ grant_type: 'authorization_code', client_id: callback.clientId, code: callback.code, code_verifier: attempt.verifier, redirect_uri: attempt.redirectUri, resource: RESOURCE });
    const fields = this.parseTokens(data);
    const identity = await this.verifyIdentity(fields.tokens?.idToken ?? fields.identityToken, callback.clientId, { nonce: attempt.nonce, subject: prior?.subject });
    const record = { ...registration, ...identity, ...fields, status: fields.scopes.includes(PLAN_SCOPE) ? 'connected' : 'identity_only', savedAt: this.now() };
    delete record.pendingTransfer; delete record.pendingRefresh;
    await store.write(record); return record;
  }
  async recoverRefresh(store, record) {
    if (!record.pendingRefresh) return record;
    const pending = record.pendingRefresh;
    validateTokens(pending.tokens);
    if (!Number.isSafeInteger(pending.receivedAt) || pending.receivedAt > this.now() + 5000 || !Array.isArray(pending.scopes) || !pending.scopes.every(s => typeof s === 'string')) throw new StudioError('storage_invalid');
    if (pending.verifyIdToken !== false) await this.verifyIdentity(pending.tokens.idToken, record.clientId, { subject: record.subject, at: pending.receivedAt });
    else if (pending.tokens.idToken !== record.tokens.idToken) throw new StudioError('storage_invalid');
    const result = { ...record, tokens: pending.tokens, scopes: pending.scopes, savedAt: this.now() };
    delete result.pendingRefresh; await store.write(result); return result;
  }
  // Caller holds the interprocess store lock throughout token use, including the child process.
  async access(store) {
    let record = await store.read();
    if (record?.pendingTransfer) throw new StudioError('transfer_pending');
    if (record?.status === 'identity_only') throw new StudioError('plan_permission_required');
    if (!record || record.status !== 'connected') throw new StudioError(record?.status === 'reauth_required' ? 'reauth_required' : 'connection_required');
    record = await this.recoverRefresh(store, record);
    if (!record.scopes.includes(PLAN_SCOPE)) throw new StudioError('plan_permission_required');
    if (record.tokens.expiresAt > this.now() + 90_000) return record;
    let data;
    try { data = await this.tokenRequest({ grant_type: 'refresh_token', client_id: record.clientId, refresh_token: record.tokens.refreshToken, resource: RESOURCE }); }
    catch (error) { if (error.code === 'reauth_required') await store.write({ ...record, status: 'reauth_required' }); throw error; }
    const fields = this.parseTokens(data, record);
    // Checkpoint rotated credentials before a possibly unavailable JWKS request.
    record = { ...record, pendingRefresh: { ...fields, receivedAt: this.now(), verifyIdToken: data.id_token !== undefined } };
    await store.write(record);
    record = await this.recoverRefresh(store, record);
    if (!record.scopes.includes(PLAN_SCOPE)) throw new StudioError('plan_permission_required');
    return record;
  }
  async importConnection(store, input, transferId) {
    const record = validateRegistration(input);
    if (record.status !== 'connected' || record.pendingRefresh || !record.scopes.includes(PLAN_SCOPE)) throw new StudioError('plan_permission_required');
    const prior = await store.read();
    if (prior && (prior.clientId !== record.clientId || prior.subject && prior.subject !== record.subject)) throw new StudioError('different_connection');
    // An acknowledgement can be lost after import. Retrying that transfer must
    // not replace a token set which the VM may already have rotated.
    if (transferId && prior?.lastTransferId === transferId) return;
    await this.verifyIdentity(record.tokens.idToken, record.clientId, { subject: record.subject });
    // Never import a laptop host ID; host.json is independently generated on the VM.
    await store.hostId();
    const { tokens, scopes, clientId, subject } = record;
    await store.write({ version: 1, app: 'learning-studio', status: 'connected', issuer: ISSUER, tokens, scopes, clientId, subject, ...(transferId ? { lastTransferId: transferId } : {}), savedAt: this.now() });
  }
  async signOut(store) {
    const record = await store.read(); if (!record) return { revoked: true };
    const refreshToken = record.pendingRefresh?.tokens?.refreshToken ?? record.tokens?.refreshToken;
    let revoked = !refreshToken;
    if (!revoked) {
      try {
        const config = await this.discovery();
        if (config.revocation_endpoint) {
          const response = await fetchPrivate(config.revocation_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: refreshToken, token_type_hint: 'refresh_token', client_id: record.clientId }) }, this.fetcher);
          revoked = response.status === 200;
        }
      } catch { revoked = false; }
    }
    const clean = { version: 1, app: 'learning-studio', status: 'disconnected', clientId: record.clientId, subject: record.subject, issuer: record.issuer, scopes: [], savedAt: this.now() };
    await store.write(clean); return { revoked };
  }
}
