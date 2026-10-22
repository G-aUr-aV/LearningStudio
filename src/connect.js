import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { authorizationUrl, constantEqual, newAttempt, validateCallback } from './oauth.js';
import { publicError, StudioError } from './errors.js';

const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const cleanLocation = 'history.replaceState(null,"","/complete");';
const scriptHash = createHash('sha256').update(cleanLocation).digest('base64');
function page(title, content, clean = false) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · Learning Studio</title><style>body{color:#19202c;background:#f7f8fa;font:17px/1.6 system-ui,sans-serif;margin:12vh auto;padding:24px;max-width:560px}h1{font-size:28px;line-height:1.2}button{font:600 16px system-ui;color:white;background:#171717;border:1px solid #171717;border-radius:10px;padding:13px 24px;cursor:pointer}button:focus-visible,a:focus-visible{outline:3px solid #315ed4;outline-offset:4px}small{display:block;color:#4d5667;margin-top:24px}a{color:#234fba}</style>${clean ? `<script>${cleanLocation}</script>` : ''}<main><p>LEARNING STUDIO · CONNECTION CHECK</p><h1>${escapeHtml(title)}</h1>${content}</main></html>`;
}

// A local browser flow only. Never expose this listener through a public tunnel.
// The caller holds ConnectionStore.locked until this server completes.
export async function startConnection({ store, oauth, port = 0, timeoutMs = 600_000, hostId: suppliedHostId, registration }) {
  const record = registration === undefined ? await store.read() : registration;
  const hostId = suppliedHostId ?? await store.hostId();
  const csrf = randomBytes(32).toString('base64url');
  let origin; let attempt; let consumed = false; let finished = false;
  let resolveDone; let rejectDone;
  const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
  void done.catch(() => {});
  const finish = (error, result) => {
    if (finished) return; finished = true;
    clearTimeout(timer);
    if (error) rejectDone(error); else resolveDone(result);
  };
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${scriptHash}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
    const send = (status, title, content, clean = false) => { response.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); response.end(page(title, content, clean)); };
    try {
      const url = new URL(request.url ?? '/', origin);
      if (request.headers.host !== new URL(origin).host || url.origin !== origin) { response.writeHead(400).end(); return; }
      if (request.method === 'GET' && url.pathname === '/' && !finished) {
        send(200, 'Connect your ChatGPT plan', `<p>Allow Learning Studio to use your ChatGPT plan for learning guides. Review the account, workspace and plan permission on OpenAI’s sign-in page.</p><form action="/start" method="post"><input type="hidden" name="csrf" value="${csrf}"><button type="submit">Continue with ChatGPT</button></form><small>Your guides remain in your installation. You can manage app access and usage in ChatGPT settings.</small>`); return;
      }
      if (request.method === 'POST' && url.pathname === '/start' && !attempt && !finished) {
        if (request.headers.origin !== origin || request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') { response.writeHead(403).end(); return; }
        let body = ''; for await (const chunk of request) { body += chunk; if (body.length > 1024) throw new StudioError('invalid_callback'); }
        const values = new URLSearchParams(body);
        if (values.getAll('csrf').length !== 1 || !constantEqual(values.get('csrf'), csrf)) { response.writeHead(403).end(); return; }
        attempt = newAttempt({ hostId, record, redirectUri: `${origin}/auth/callback` });
        response.writeHead(303, { Location: authorizationUrl(attempt) }); response.end(); return;
      }
      if (request.method === 'GET' && url.pathname === '/auth/callback' && attempt && !consumed && !finished) {
        let callback;
        try { callback = validateCallback(url.searchParams, attempt); }
        catch (error) {
          const safe = publicError(error);
          send(400, 'Sign-in could not finish', `<p>${escapeHtml(safe.message)}</p>`, true);
          if (safe.code !== 'invalid_callback') { consumed = true; finish(error); } return;
        }
        consumed = true;
        try {
          const connection = await oauth.finishSignIn(store, attempt, callback);
          send(200, 'Connection checked', `<p>${connection.scopes.includes('chatgpt.tokens.use.direct') ? 'ChatGPT plan usage is enabled. Return to the helper to finish connecting your installation.' : 'Sign-in worked, but plan usage was not granted. Return to the helper to reconnect.'}</p><p>You can close this tab.</p>`, true);
          finish(null, connection);
        } catch (error) { send(400, 'Sign-in could not finish', `<p>${escapeHtml(publicError(error).message)}</p>`, true); finish(error); }
        return;
      }
      response.writeHead(404).end();
    } catch (error) { if (!response.headersSent) send(400, 'Connection error', `<p>${escapeHtml(publicError(error).message)}</p>`); else response.end(); finish(error); }
  });
  server.requestTimeout = 20_000; server.headersTimeout = 10_000;
  let timer;
  await new Promise((resolve, reject) => { server.once('error', () => reject(new StudioError('codex_unavailable'))); server.listen(port, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  timer = setTimeout(() => { finish(new StudioError('signin_expired')); server.closeAllConnections(); server.close(); }, timeoutMs);
  return { url: origin, done, close: async () => { clearTimeout(timer); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } };
}

export async function openBrowser(url) {
  const [command, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  return new Promise(resolve => {
    const child = spawn(command, args, { shell: false, stdio: 'ignore' });
    child.once('error', () => resolve(false)); child.once('exit', code => resolve(code === 0));
  });
}
