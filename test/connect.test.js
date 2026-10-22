import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConnectionStore } from '../src/store.js';
import { startConnection } from '../src/connect.js';

test('loopback browser flow rejects cross-origin starts and bad state, then completes once', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-http-test-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new ConnectionStore(directory); let exchanges = 0;
  await store.locked(async locked => {
    const server = await startConnection({ store: locked, oauth: { finishSignIn: async () => { exchanges++; return { scopes: ['chatgpt.tokens.use.direct'] }; } } });
    t.after(() => server.close());
    const root = await fetch(server.url); const html = await root.text();
    assert.equal(root.status, 200); assert.equal(root.headers.get('cache-control'), 'no-store');
    assert.ok(root.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
    const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
    const evil = await fetch(`${server.url}/start`, { method: 'POST', headers: { origin: 'https://example.com', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf }), redirect: 'manual' });
    assert.equal(evil.status, 403);
    const start = await fetch(`${server.url}/start`, { method: 'POST', headers: { origin: server.url, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf }), redirect: 'manual' });
    assert.equal(start.status, 303); const authorize = new URL(start.headers.get('location'));
    assert.equal(authorize.origin, 'https://auth.openai.com');
    const callback = new URL(authorize.searchParams.get('redirect_uri'));
    callback.search = new URLSearchParams({ code: 'synthetic-code', client_id: 'oaiapp_synthetic', state: 'invalid' }).toString();
    const invalid = await fetch(callback); assert.equal(invalid.status, 400); assert.equal(exchanges, 0);
    callback.searchParams.set('state', authorize.searchParams.get('state'));
    const success = await fetch(callback); assert.equal(success.status, 200); assert.equal(exchanges, 1);
    assert.ok((await success.text()).includes('history.replaceState'));
    assert.deepEqual((await server.done).scopes, ['chatgpt.tokens.use.direct']);
    assert.equal((await fetch(callback)).status, 404); assert.equal(exchanges, 1);
    await server.close();
  });
});
