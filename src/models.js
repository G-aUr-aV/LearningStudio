import { RESOURCE } from './oauth.js';
import { fetchPrivate, providerError, readJsonResponse, StudioError } from './errors.js';

export async function listModels(record, fetcher = fetch) {
  const response = await fetchPrivate(`${RESOURCE}/models`, { headers: { Authorization: `Bearer ${record.tokens.accessToken}`, accept: 'application/json' } }, fetcher);
  const result = await readJsonResponse(response);
  if (!response.ok) throw providerError(result, response.status);
  if (!Array.isArray(result?.models)) throw new StudioError('provider_unavailable');
  const models = result.models.filter(m => m?.visibility === 'list' && typeof m.slug === 'string' && /^[a-zA-Z0-9_.:-]{1,100}$/.test(m.slug) && typeof m.display_name === 'string').map(m => ({ slug: m.slug, displayName: m.display_name.slice(0, 120) }));
  if (!models.length) throw new StudioError('no_models');
  return models;
}
