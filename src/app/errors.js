import { StudioError, publicError } from '../errors.js';
const messages = {
  access_required: 'Unlock Learning Studio to continue.',
  access_invalid: 'The passphrase did not match. Try again.',
  passphrase_invalid: 'Use a passphrase between 14 and 256 characters.',
  access_rate_limit: 'Too many attempts. Wait a little before trying again.',
  access_pair_required: 'Pair this browser with the server before creating a passphrase.',
  access_setup_closed: 'A passphrase is already set. Sign in to continue.',
  invalid_request: 'Check the supplied values and try again.',
  research_incomplete: 'Research did not produce a valid, source-backed plan. Your inputs are saved; try research again.',
  guide_incomplete: 'The generated guide did not pass content validation. Your approved plan is saved; try building again.',
  not_found: 'This item could not be found.',
  request_too_large: 'This file or request exceeds the supported size limit.',
  unsafe_origin: 'Open Learning Studio from its configured address to continue.',
  package_invalid: 'This guide package is incomplete, damaged, or contains unsupported files.',
  package_version: 'This guide package needs a newer version of Learning Studio.',
  package_asset_missing: 'A required visual asset is missing from this guide package.',
  extraction_failed: 'The attachment could not be read. Check its format or try another copy.',
  draft_changed: 'The learning request changed. Research the updated request before building.',
  source_selection: 'Choose at least one source and keep a lesson in the outline.',
  job_busy: 'Another operation is already running. Wait for it to finish, then try again.',
  connection_required: 'Connect your ChatGPT plan in Settings before researching a new guide. Your library stays available.',
  server_error: 'The request could not finish. Your saved library has been preserved.',
};
export class AppError extends Error {
  constructor(code, status = 400) { super(messages[code] ?? messages.server_error); this.code = code in messages ? code : 'server_error'; this.status = status; }
}
export function safeError(error) {
  if (error instanceof AppError) return { code: error.code, message: error.message };
  if (error instanceof StudioError) return publicError(error);
  return { code: 'server_error', message: messages.server_error };
}
