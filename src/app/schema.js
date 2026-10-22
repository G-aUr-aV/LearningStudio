import Ajv from 'ajv';
import { VISUAL_TYPES, idPattern } from '../../shared/models.js';
import { AppError } from './errors.js';
const text = (max = 4000, min = 1) => ({ type: 'string', minLength: min, maxLength: max });
const id = { type: 'string', pattern: idPattern.source };
const list = (items, max = 20, min = 0) => ({ type: 'array', items, maxItems: max, minItems: min });
const obj = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
export const questionSchema = obj({ id, type: { enum: ['choice', 'teach-back'] }, prompt: text(1000), choices: list(text(500), 6), correctIndex: { type: 'integer', minimum: -1, maximum: 5 }, explanation: text(2000), hint: text(1000), sourceIds: list(id, 10) });
export const sourceSchema = obj({ id, kind: { enum: ['web', 'upload'] }, title: text(300), locator: text(2048), excerpt: text(2000, 0), checkedAt: text(40, 0) });
export const lessonSchema = obj({ id, group: text(120), title: text(200), kicker: text(250), explanation: text(8000), example: obj({ title: text(200), body: text(4000) }), claims: list(obj({ text: text(1600), sourceIds: list(id, 10, 1) }), 15, 1), visual: obj({ type: { enum: VISUAL_TYPES }, caption: text(600), steps: list(text(1000), 30), payload: text(10000, 0), assetIds: list(id, 8), assumptions: text(2000) }), questions: list(questionSchema, 40, 1) });
export const documentSchema = obj({ formatVersion: { const: 1 }, title: text(200), summary: text(1500), tags: list(text(40), 12), level: text(80), minutes: { type: 'integer', minimum: 1, maximum: 600 }, sources: list(sourceSchema, 40, 1), assets: list(obj({ id, sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' }, mime: { enum: ['image/png', 'image/jpeg', 'image/webp'] }, credit: text(500), source: text(2048, 0) }), 20), lessons: list(lessonSchema, 60, 1) });
export const planSchema = obj({ title: text(200), objective: text(1000), runningExample: text(1500), lessons: list(obj({ id, title: text(200), focus: text(1000) }), 12, 2), sources: list(sourceSchema, 20, 1), uncertainties: list(text(1000), 10) });
documentSchema.properties.generation = obj({provider:text(100),model:text(200),createdAt:text(40),rendererVersion:{const:1}});
const ajv = new Ajv({ strict: false, allErrors: false });
const documentValidator = ajv.compile(documentSchema); const planValidator = ajv.compile(planSchema);
export function publicUrl(value) {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !url.hostname.includes('.') || url.hostname.endsWith('.local') || url.hostname.endsWith('.internal') || url.hostname === 'localhost' || /^[\d.]+$/.test(url.hostname) || url.hostname.includes(':')) return false;
    return true;
  } catch { return false; }
}
function sourceChecks(sources) {
  const ids = new Set();
  for (const source of sources) {
    if (ids.has(source.id) || (source.kind === 'web' && !publicUrl(source.locator)) || (source.kind === 'upload' && !idPattern.test(source.locator))) throw new AppError('package_invalid');
    ids.add(source.id);
  }
  return ids;
}
export function validateDocument(value) {
  if (!documentValidator(value)) throw new AppError('package_invalid');
  const sources = sourceChecks(value.sources); const lessons = new Set(); const questions = new Set(); const assets = new Set();
  for (const asset of value.assets) { if (assets.has(asset.id)) throw new AppError('package_invalid'); assets.add(asset.id); }
  for (const asset of value.assets) if(asset.source&&!publicUrl(asset.source))throw new AppError('package_invalid');
  for (const lesson of value.lessons) {
    if (lessons.has(lesson.id)) throw new AppError('package_invalid'); lessons.add(lesson.id);
    if (lesson.visual.assetIds.some(key => !assets.has(key))) throw new AppError('package_asset_missing');
    if (lesson.visual.type === 'moon-phases' && lesson.visual.assetIds.length < 2) throw new AppError('package_asset_missing');
    if(['sequence','comparison','cause-effect','timeline'].includes(lesson.visual.type)&&lesson.visual.steps.length<2)throw new AppError('package_invalid');
    for (const claim of lesson.claims) if (claim.sourceIds.some(key => !sources.has(key))) throw new AppError('package_invalid');
    for (const question of lesson.questions) {
      if (questions.has(question.id) || question.sourceIds.some(key => !sources.has(key))) throw new AppError('package_invalid');
      if (question.type === 'choice' && (question.choices.length < 2 || question.correctIndex < 0 || question.correctIndex >= question.choices.length)) throw new AppError('package_invalid');
      if (question.type === 'teach-back' && (question.correctIndex !== -1 || question.choices.length !== 0)) throw new AppError('package_invalid');
      questions.add(question.id);
    }
  }
  return value;
}
export function validatePlan(value, { retrieved = null, uploadIds = null } = {}) {
  if (!planValidator(value)) throw new AppError('invalid_request'); sourceChecks(value.sources);
  if (new Set(value.lessons.map(l => l.id)).size !== value.lessons.length) throw new AppError('invalid_request');
  for (const source of value.sources) {
    if (retrieved && source.kind === 'web' && !retrieved.has(source.locator.replace(/#.*$/, ''))) throw new AppError('source_selection');
    if (uploadIds && source.kind === 'upload' && !uploadIds.has(source.locator)) throw new AppError('source_selection');
  }
  return value;
}
export function validateDraft(input) {
  if (!input || typeof input.topic !== 'string' || input.topic.length > 3000 || typeof input.notes !== 'string' || input.notes.length > 100000 || typeof input.outcome !== 'string' || input.outcome.length > 2000 || !['beginner', 'some-knowledge', 'experienced'].includes(input.level) || ![10,20,45,90].includes(input.minutes) || !Array.isArray(input.links) || input.links.length > 10 || input.links.some(link => typeof link !== 'string' || !publicUrl(link))) throw new AppError('invalid_request');
  return { topic: input.topic.trim(), notes: input.notes, outcome: input.outcome.trim(), level: input.level, minutes: input.minutes, links: input.links };
}
