import { join, resolve } from 'node:path';
import { CodexClient } from '../codex.js';
import { ConnectionStore, configDirectory, preparePrivateDirectory } from '../store.js';
import { OAuth } from '../oauth.js';
import { listModels } from '../models.js';
import { StudioError } from '../errors.js';

// The two protocols have separate credentials, providers and model discovery.
// A Codex-managed token is never extracted or sent to the app-grant API.
export class AppGrantConnection {
  constructor({ store = new ConnectionStore(), oauth = new OAuth(), models = listModels, createClient = options => CodexClient.start(options) } = {}) {
    Object.assign(this, { store, oauth, models, createClient });
  }
  async status() {
    const record = await this.store.read();
    return { mode: 'app-grant', status: record?.status ?? 'not-connected', planUsageGranted: record?.scopes.includes('chatgpt.tokens.use.direct') ?? false };
  }
  async use({ directory, research }, action) {
    return this.store.locked(async store => {
      const record = await this.oauth.access(store);
      const [model] = await this.models(record);
      if (!model) throw new StudioError('no_models');
      let client;
      try {
        client = await this.createClient({ accessToken: record.tokens.accessToken, directory, research });
        return await action({ client, model, provider: 'codex-chatgpt-plan' });
      } finally { await client?.close(); }
    });
  }
  async close() {}
}

const emptyStatus = () => ({ mode: 'codex', status: 'not-connected', planUsageGranted: false });
const safeAccount = result => {
  if (result?.account?.type !== 'chatgpt') return emptyStatus();
  const planType = result.account.planType;
  return { mode: 'codex', status: 'connected', planUsageGranted: true, ...(typeof planType === 'string' && /^[a-z_0-9]{1,50}$/.test(planType) ? { planType } : {}) };
};

export class ManagedCodexConnection {
  constructor({ codexHome = join(configDirectory(), 'codex'), createClient = options => CodexClient.start(options), loginTimeoutMs = 600_000 } = {}) {
    this.codexHome = resolve(codexHome);
    this.createClient = createClient;
    this.guard = new ConnectionStore(this.codexHome);
    this.loginTimeoutMs = loginTimeoutMs;
    this.cached = emptyStatus();
    this.client = null; this.login = null; this.busy = false; this.startingLogin = false; this.earlyEvents = []; this.stopped = false;
  }
  async control() {
    if (this.stopped) throw new StudioError('codex_unavailable');
    if (!this.client || this.client.closed) {
      await preparePrivateDirectory(this.codexHome);
      this.client = await this.createClient({ authMode: 'managed', codexHome: this.codexHome, directory: join(this.codexHome, 'connection'), research: false });
      this.client.listeners.add(message => this.notification(message));
    }
    return this.client;
  }
  notification(message) {
    if (message.method === '__closed') {
      this.clearLogin(); this.cached = { ...emptyStatus(), status: 'needs-attention' }; return;
    }
    if (message.method !== 'account/login/completed') return;
    if (this.startingLogin) { this.earlyEvents.push(message); return; }
    if (!this.login || message.params?.loginId !== this.login.id) return;
    this.clearLogin();
    // Read account state on the next status request. Never expose provider error text.
    this.cached = message.params.success ? { ...emptyStatus(), status: 'checking' } : { ...emptyStatus(), error: new StudioError('signin_expired').message };
  }
  clearLogin() { clearTimeout(this.loginTimer); this.loginTimer = null; this.login = null; }
  publicStatus() {
    return { ...this.cached, ...(this.busy ? { busy: true } : {}), ...(this.login ? { login: { verificationUrl: this.login.verificationUrl, userCode: this.login.userCode, expiresAt: this.login.expiresAt } } : {}) };
  }
  async status() {
    if (this.busy) return this.publicStatus();
    try {
      return await this.guard.locked(async () => {
        const client = await this.control();
        const previousError = this.cached.error, needsReauth = this.cached.status === 'reauth_required';
        this.cached = safeAccount(await client.request('account/read', { refreshToken: false }));
        if (needsReauth && this.cached.status === 'connected') this.cached = { ...emptyStatus(), status: 'reauth_required' };
        if (this.cached.status === 'connected') this.clearLogin();
        else if (previousError) this.cached.error = previousError;
        return this.publicStatus();
      });
    } catch (error) {
      if (error.code === 'connection_busy') return { ...this.publicStatus(), busy: true };
      throw error;
    }
  }
  async beginLogin() {
    if (this.busy) throw new StudioError('connection_busy');
    return this.guard.locked(async () => {
      if (this.login) return this.publicStatus();
      const client = await this.control();
      if (this.cached.status === 'reauth_required') await client.request('account/logout', {});
      this.cached = safeAccount(await client.request('account/read', { refreshToken: false }));
      if (this.cached.status === 'connected') return this.publicStatus();
      this.startingLogin = true; this.earlyEvents = [];
      try {
        const result = await client.request('account/login/start', { type: 'chatgptDeviceCode' });
        if (result?.type !== 'chatgptDeviceCode' || typeof result.loginId !== 'string' || !/^[a-zA-Z0-9-]{1,200}$/.test(result.loginId) ||
            typeof result.userCode !== 'string' || !/^[a-zA-Z0-9-]{4,32}$/.test(result.userCode) ||
            !['https://auth.openai.com/codex/device', 'https://auth.openai.com/codex/device/'].includes(result.verificationUrl)) {
          // Do not leave an undisplayed/unvalidated login running.
          await this.dropControl(); throw new StudioError('protocol_error');
        }
        this.login = { id: result.loginId, userCode: result.userCode, verificationUrl: result.verificationUrl, expiresAt: Date.now() + this.loginTimeoutMs };
        this.loginTimer = setTimeout(() => { void this.cancelLogin().then(() => { this.cached.error = new StudioError('signin_expired').message; }).catch(() => {}); }, this.loginTimeoutMs);
        this.loginTimer.unref?.();
      } finally { this.startingLogin = false; }
      for (const message of this.earlyEvents) this.notification(message);
      this.earlyEvents = [];
      return this.publicStatus();
    });
  }
  async cancelLogin() {
    if (this.busy) throw new StudioError('connection_busy');
    return this.guard.locked(async () => {
      const id = this.login?.id; this.clearLogin();
      if (id && this.client && !this.client.closed) await this.client.request('account/login/cancel', { loginId: id });
      this.cached = emptyStatus(); return this.publicStatus();
    });
  }
  async signout() {
    if (this.busy) throw new StudioError('connection_busy');
    return this.guard.locked(async () => {
      const client = await this.control();
      const id = this.login?.id; this.clearLogin();
      if (id) await client.request('account/login/cancel', { loginId: id });
      await client.request('account/logout', {});
      this.cached = safeAccount(await client.request('account/read', { refreshToken: false }));
      if (this.cached.status === 'connected') throw new StudioError('protocol_error');
      await this.dropControl(); return this.publicStatus();
    });
  }
  async dropControl() {
    const client = this.client; this.client = null;
    // A deliberate process close is not a failed login notification.
    client?.listeners.clear(); await client?.close();
  }
  async use({ directory, research }, action) {
    if (this.busy || this.login) throw new StudioError('connection_busy');
    return this.guard.locked(async () => {
      this.busy = true; let client;
      try {
        await this.dropControl();
        client = await this.createClient({ authMode: 'managed', codexHome: this.codexHome, directory, research });
        this.cached = safeAccount(await client.request('account/read', { refreshToken: false }));
        if (this.cached.status !== 'connected') throw new StudioError('connection_required');
        const models = []; let cursor;
        for (let page = 0; page < 4; page++) {
          const result = await client.request('model/list', { limit: 100, includeHidden: false, ...(cursor ? { cursor } : {}) });
          if (!Array.isArray(result?.data)) throw new StudioError('protocol_error');
          for (const model of result.data) if (!model.hidden && typeof model.model === 'string' && /^[a-zA-Z0-9_.:-]{1,100}$/.test(model.model)) models.push({ slug: model.model, isDefault: model.isDefault === true });
          cursor = result.nextCursor; if (!cursor) break;
        }
        const model = models.find(m => m.isDefault) ?? models[0];
        if (!model) throw new StudioError('no_models');
        return await action({ client, model, provider: 'codex-chatgpt' });
      } catch (error) {
        if (error.code === 'reauth_required') this.cached = { ...emptyStatus(), status: 'reauth_required' };
        throw error;
      } finally { await client?.close(); this.busy = false; }
    });
  }
  async close() { this.stopped = true; this.clearLogin(); await this.dropControl(); }
}
