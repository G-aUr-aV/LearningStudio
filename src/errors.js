const messages = {
  connection_required: 'Connect Learning Studio to ChatGPT first.',
  plan_permission_required: 'ChatGPT plan usage was not granted. Reconnect and enable it.',
  connection_busy: 'Another Learning Studio connection or generation operation is running.',
  storage_invalid: 'Learning Studio private state is invalid or has unsafe permissions.',
  storage_failed: 'Learning Studio could not save its private state.',
  invalid_callback: 'The sign-in callback did not match this attempt.',
  registration_incomplete: 'ChatGPT did not return a usable app registration. Start sign-in again.',
  access_denied: 'ChatGPT sign-in was cancelled or permission was declined.',
  signin_expired: 'The sign-in attempt expired. Start a new attempt.',
  invalid_identity: 'The ChatGPT identity could not be verified. Reconnect.',
  identity_unavailable: 'ChatGPT identity verification is unavailable. The connection has been preserved.',
  invalid_token_response: 'ChatGPT returned incomplete connection information. Reconnect.',
  reauth_required: 'This ChatGPT connection needs a new sign-in.',
  subscription_sharing_user_not_eligible: 'This account is not eligible for ChatGPT plan usage.',
  usage_limit_exceeded: 'The ChatGPT usage allowance for this request has been reached. Review Usage in ChatGPT settings.',
  usage_unavailable: 'ChatGPT plan usage is temporarily unavailable. Try again later.',
  unsupported_capability: 'The selected model or ChatGPT connection does not support this capability.',
  route_not_supported: 'This request is not supported by ChatGPT plan usage.',
  provider_unavailable: 'OpenAI could not be reached or returned an unexpected response.',
  no_models: 'No selectable models were returned for this connection.',
  model_unavailable: 'The selected model is not in this connection’s model list.',
  codex_unavailable: 'The supported Codex app-server could not be started.',
  protocol_error: 'Codex app-server returned an unexpected or incomplete response.',
  generation_failed: 'The generation did not complete. No finished guide was saved.',
  generation_cancelled: 'The generation was cancelled. No finished guide was saved.',
  generation_timeout: 'The generation timed out. No finished guide was saved.',
  invalid_guide: 'The completed output did not pass guide validation.',
  research_unverified: 'No completed web retrieval supporting the guide’s sources was observed.',
  attachment_unsupported: 'This proof of concept supports text, Markdown, CSV, PDF and PNG/JPEG/WebP inputs.',
  attachment_invalid: 'The attachment is invalid, too large, or contains no usable text.',
  pdf_tool_required: 'PDF text extraction requires the pdftotext command from Poppler.',
  pdf_needs_ocr: 'This PDF has no extractable text. Scanned-PDF OCR is a later integration check.',
  invalid_arguments: 'Check the command arguments. Run node src/cli.js help for examples.',
  transfer_failed: 'The VM did not confirm the connection transfer. The local connection has been preserved.',
  transfer_pending: 'This connection is being transferred to the VM. Run the local helper with the same --vm destination to finish; do not use it locally.',
  different_connection: 'The destination already has a different ChatGPT registration. It was preserved.',
  revocation_unconfirmed: 'Local sign-out finished, but remote revocation was not confirmed. Disconnect Learning Studio in ChatGPT settings.',
};

export class StudioError extends Error {
  constructor(code) { super(messages[code] ?? messages.provider_unavailable); this.name = 'StudioError'; this.code = code in messages ? code : 'provider_unavailable'; }
}
export function publicError(error) {
  const safe = error instanceof StudioError ? error : new StudioError('provider_unavailable');
  return { code: safe.code, message: safe.message };
}
export function providerError(data, status = 0) {
  const raw = typeof data === 'string' ? data : typeof data?.error === 'string' ? data.error : data?.error?.code ?? data?.code ?? data?.detail?.code;
  const map = { invalid_grant: 'reauth_required', invalid_token: 'reauth_required', invalid_user: 'reauth_required', invalidauthorizationcontext: 'reauth_required', usageLimitExceeded: 'usage_limit_exceeded', unauthorized: 'reauth_required', badRequest: 'unsupported_capability' };
  if (typeof raw === 'string' && raw in messages) return new StudioError(raw);
  if (typeof raw === 'string' && raw in map) return new StudioError(map[raw]);
  return new StudioError(status === 401 ? 'reauth_required' : status === 429 ? 'usage_limit_exceeded' : 'provider_unavailable');
}

export async function fetchPrivate(url, options = {}, fetcher = fetch) {
  try { return await fetcher(url, { ...options, redirect: 'error', signal: options.signal ?? AbortSignal.timeout(20_000) }); }
  catch { throw new StudioError('provider_unavailable'); }
}
export async function readJsonResponse(response) {
  try {
    const text = await response.text();
    if (text.length > 2_000_000) throw new Error();
    return JSON.parse(text);
  } catch { throw new StudioError('provider_unavailable'); }
}
