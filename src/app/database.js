import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import { join } from 'node:path';
import { chmod } from 'node:fs/promises';
import { preparePrivateDirectory } from '../store.js';
import { validateDocument, validateDraft } from './schema.js';
import { AppError } from './errors.js';
import { questionList, learningCounts } from '../../shared/models.js';

export class Library {
  static async open(directory) { await preparePrivateDirectory(directory); const filename = join(directory, 'library.sqlite'); const result = new Library(filename); await chmod(filename, 0o600); return result; }
  constructor(filename = ':memory:') {
    this.db = new DatabaseSync(filename, { timeout: 5000 });
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS guides(id TEXT PRIMARY KEY, document TEXT NOT NULL, kind TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, fingerprint TEXT);
      CREATE TABLE IF NOT EXISTS learning(guide_id TEXT PRIMARY KEY REFERENCES guides(id) ON DELETE CASCADE, state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS guide_files(guide_id TEXT NOT NULL REFERENCES guides(id),id TEXT NOT NULL,name TEXT NOT NULL,sha256 TEXT NOT NULL,PRIMARY KEY(guide_id,id));
      CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(guide_id UNINDEXED, lesson_id UNINDEXED, title, body, tags, note, tokenize='unicode61 remove_diacritics 2');
      CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY, body TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0, plan TEXT, plan_revision INTEGER, selected_sources TEXT, created TEXT NOT NULL, updated TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS uploads(id TEXT PRIMARY KEY, draft_id TEXT NOT NULL REFERENCES drafts(id), name TEXT NOT NULL, path TEXT NOT NULL, status TEXT NOT NULL, metadata TEXT, normalized TEXT, error TEXT);
      CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, draft_id TEXT REFERENCES drafts(id), kind TEXT NOT NULL, status TEXT NOT NULL, phase TEXT NOT NULL, result TEXT, error TEXT, created TEXT NOT NULL, updated TEXT NOT NULL);`);
    const fingerprint=this.db.prepare('UPDATE guides SET fingerprint=? WHERE id=?');
    for(const row of this.db.prepare('SELECT id,document FROM guides WHERE fingerprint IS NULL').all())fingerprint.run(createHash('sha256').update(row.document).digest('hex'),row.id);
    this.db.prepare("UPDATE jobs SET status='interrupted',phase='interrupted' WHERE status IN ('running','queued')").run();
    this.db.prepare("UPDATE uploads SET status='failed',error='Extraction was interrupted. Retry this attachment.' WHERE status='processing'").run();
  }
  close() { this.db.close(); }
  transaction(fn) { this.db.exec('BEGIN IMMEDIATE'); try { const value = fn(); this.db.exec('COMMIT'); return value; } catch (error) { this.db.exec('ROLLBACK'); throw error; } }
  setting(key, value) { if (value !== undefined) this.db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value)); const row = this.db.prepare('SELECT value FROM settings WHERE key=?').get(key); return row ? JSON.parse(row.value) : null; }
  insert(document, { kind = 'generated', state = {}, fingerprint = null, originals = [] } = {}) {
    validateDocument(document); fingerprint ??= createHash('sha256').update(JSON.stringify(document)).digest('hex'); const id = randomUUID(); const now = new Date().toISOString();
    return this.transaction(() => {
      this.db.prepare('INSERT INTO guides(id,document,kind,created,updated,fingerprint) VALUES(?,?,?,?,?,?)').run(id, JSON.stringify(document), kind, now, now, fingerprint);
      this.db.prepare('INSERT INTO learning VALUES(?,?)').run(id, JSON.stringify(this.cleanState(document, state)));
      for(const original of originals)this.addOriginal(id,original);
      this.index(id); return this.get(id);
    });
  }
  get(id) {
    const row = this.db.prepare('SELECT * FROM guides WHERE id=?').get(id); if (!row) throw new AppError('not_found',404);
    const document = JSON.parse(row.document); const state = JSON.parse(this.db.prepare('SELECT state FROM learning WHERE guide_id=?').get(id).state);
    return { id, document, state, kind: row.kind, createdAt: row.created, updatedAt: row.updated, archived: Boolean(row.archived), counts: learningCounts(document, state) };
  }
  index(id) {
    const { document, state } = this.get(id); this.db.prepare('DELETE FROM search_index WHERE guide_id=?').run(id);
    const add = this.db.prepare('INSERT INTO search_index(guide_id,lesson_id,title,body,tags,note) VALUES(?,?,?,?,?,?)');
    for (const lesson of document.lessons) add.run(id, lesson.id, `${document.title} ${lesson.title}`, [document.summary, lesson.explanation, lesson.example.body, ...lesson.claims.map(c=>c.text), ...lesson.questions.map(q=>q.prompt)].join(' '), document.tags.join(' '), state.notes?.[lesson.id] ?? '');
  }
  list({ query = '', filter = 'all', tag = '', sort = 'recent' } = {}) {
    let hits = new Map();
    if (query.trim()) {
      const words = query.normalize('NFKC').match(/[\p{L}\p{N}_]+/gu)?.slice(0,10) ?? [];
      if (!words.length) return [];
      const match = words.map(word=>`"${word.replaceAll('"','')}"*`).join(' AND ');
      for (const row of this.db.prepare("SELECT guide_id,lesson_id,snippet(search_index,-1,'','', ' … ',24) AS snippet FROM search_index WHERE search_index MATCH ? ORDER BY bm25(search_index) LIMIT 100").all(match)) { if (!hits.has(row.guide_id)) hits.set(row.guide_id, []); hits.get(row.guide_id).push({ lessonId: row.lesson_id, snippet: row.snippet }); }
    }
    const rows = this.db.prepare('SELECT id FROM guides ORDER BY updated DESC').all();
    const result = [];
    for (const row of rows) {
      const item = this.get(row.id);
      if ((filter === 'archived') !== item.archived || query.trim() && !hits.has(item.id) || tag && !item.document.tags.includes(tag)) continue;
      if (filter === 'in-progress' && !((item.counts.read > 0 || item.counts.answered > 0) && (item.counts.read < item.counts.lessons || item.counts.answered < item.counts.questions)) || filter === 'bookmarked' && !Object.values(item.state.lessons ?? {}).some(x=>x.bookmarked) || filter === 'review' && !item.counts.revisit) continue;
      result.push({ id: item.id, title: item.document.title, summary: item.document.summary, tags: item.document.tags, minutes: item.document.minutes, kind: item.kind, createdAt: item.createdAt, updatedAt: item.updatedAt, archived: item.archived, counts: item.counts, lastLessonId: item.state.lastLessonId ?? item.document.lessons[0].id, matches: hits.get(item.id)?.slice(0,4) ?? [], visual: item.document.lessons.find(l=>l.visual.type === 'moon-phases') ? 'moon-phases' : item.document.lessons[0].visual.type });
    }
    if (sort === 'title') result.sort((a,b)=>a.title.localeCompare(b.title));
    return result;
  }
  cleanState(document, input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || JSON.stringify(input).length > 500000) throw new AppError('invalid_request');
    const state = { lessons: {}, answers: {}, notes: {} }; const questions = new Map(questionList(document).map(q=>[q.id,q]));
    const lessonIds = new Set(document.lessons.map(l=>l.id));
    if (input.lastLessonId && lessonIds.has(input.lastLessonId)) state.lastLessonId = input.lastLessonId;
    for (const [id, item] of Object.entries(input.lessons ?? {})) {
      if (!lessonIds.has(id) || !item || typeof item !== 'object') throw new AppError('invalid_request');
      state.lessons[id] = { read: Boolean(item.read), bookmarked: Boolean(item.bookmarked), flagged: Boolean(item.flagged) };
      if (item.model && typeof item.model === 'object' && !Array.isArray(item.model) && JSON.stringify(item.model).length < 3000) {
        const model={};for(const [key,value] of Object.entries(item.model)){
          if(['jitter','playing'].includes(key)&&typeof value==='boolean')model[key]=value;
          if(typeof value!=='number'||!Number.isFinite(value))continue;
          if(key==='angle')model.angle=((value%360)+360)%360;
          if(key==='step')model.step=Math.max(0,Math.min(29,Math.round(value)));
          if(key==='attempts')model.attempts=Math.max(2,Math.min(6,Math.round(value)));
          if(key==='base')model.base=Math.max(250,Math.min(2000,Math.round(value)));
        }state.lessons[id].model=model;
      }
    }
    for (const [id, note] of Object.entries(input.notes ?? {})) { if (!lessonIds.has(id) || typeof note !== 'string' || note.length > 30000) throw new AppError('invalid_request'); state.notes[id] = note; }
    for (const [id, answer] of Object.entries(input.answers ?? {})) {
      const question = questions.get(id);
      if (!question || !answer || typeof answer !== 'object' || !['untouched','draft','answered','skipped'].includes(answer.status ?? 'untouched') || answer.draft !== undefined && typeof answer.draft !== 'string' || (answer.draft ?? '').length > 20000) throw new AppError('invalid_request');
      state.answers[id] = { status: answer.status ?? 'untouched', draft: answer.draft ?? '', flagged: Boolean(answer.flagged), hintShown: Boolean(answer.hintShown), revealed: Boolean(answer.revealed), selfAssessment: ['revisit','understood'].includes(answer.selfAssessment) ? answer.selfAssessment : null, attempts: (Array.isArray(answer.attempts) ? answer.attempts : []).slice(-30).map(attempt=>({ value: String(attempt.value).slice(0,20000), correct: attempt.correct === null ? null : Boolean(attempt.correct), at: typeof attempt.at === 'string' ? attempt.at.slice(0,40) : '', withHelp: Boolean(attempt.withHelp) })) };
    }
    if (input.lastQuestionId && questions.has(input.lastQuestionId)) state.lastQuestionId = input.lastQuestionId;
    return state;
  }
  patchState(id, patch) {
    const item = this.get(id); const current = item.state;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new AppError('invalid_request');
    for (const key of Object.keys(patch)) if (!['lastLessonId','lastQuestionId','lessons','answers','notes'].includes(key)) throw new AppError('invalid_request');
    const merged = { ...current, ...patch };
    for (const key of ['lessons','answers']) { merged[key] = { ...current[key] }; for (const [entry,value] of Object.entries(patch[key] ?? {})){if(['__proto__','constructor','prototype'].includes(entry))throw new AppError('invalid_request');merged[key][entry] = { ...current[key]?.[entry], ...value };} }
    merged.notes = { ...current.notes, ...patch.notes };
    const state = this.cleanState(item.document, merged);
    this.transaction(()=> { this.db.prepare('UPDATE learning SET state=? WHERE guide_id=?').run(JSON.stringify(state), id); this.db.prepare('UPDATE guides SET updated=? WHERE id=?').run(new Date().toISOString(),id); this.index(id); });
    return state;
  }
  checkAnswer(id, questionId, { value, reveal = false, selfAssessment = null }) {
    const item = this.get(id); const question = questionList(item.document).find(q=>q.id === questionId); if (!question) throw new AppError('not_found',404);
    const previous = item.state.answers[questionId] ?? { draft: '', attempts: [] }; let answer;
    if (question.type === 'choice') {
      if (!/^\d$/.test(String(value)) || Number(value) >= question.choices.length) throw new AppError('invalid_request');
      answer = { ...previous, draft: String(value), status: 'answered', revealed: true, attempts: [...(previous.attempts ?? []), { value: String(value), correct: Number(value) === question.correctIndex, at: new Date().toISOString(), withHelp: previous.hintShown || previous.revealed }] };
    } else {
      if (typeof value !== 'string' || !value.trim() || value.length > 20000 || !reveal && !['understood','revisit'].includes(selfAssessment)) throw new AppError('invalid_request');
      answer = { ...previous, draft: value, revealed: true, status: reveal ? 'draft' : 'answered', selfAssessment: reveal ? null : selfAssessment, attempts: reveal ? previous.attempts : [...(previous.attempts ?? []), { value, correct: null, at: new Date().toISOString(), withHelp: true }] };
    }
    return this.patchState(id, { answers: { [questionId]: answer } });
  }
  archive(id, archived) { this.get(id); this.db.prepare('UPDATE guides SET archived=?,updated=? WHERE id=?').run(archived?1:0,new Date().toISOString(),id); return this.get(id); }
  duplicate(fingerprint) { const row=this.db.prepare('SELECT id FROM guides WHERE fingerprint=? ORDER BY created LIMIT 1').get(fingerprint); return row?.id ?? null; }
  originals(id) { return this.db.prepare('SELECT id,name,sha256 FROM guide_files WHERE guide_id=?').all(id); }
  addOriginal(guideId,file) { this.db.prepare('INSERT OR REPLACE INTO guide_files VALUES(?,?,?,?)').run(guideId,file.id,file.name,file.sha256); }
  review() { return this.list().flatMap(summary=>{ const item=this.get(summary.id); return questionList(item.document).filter(q=>{ const a=item.state.answers[q.id]; return a?.flagged || a?.attempts?.at(-1)?.correct === false || a?.selfAssessment === 'revisit'; }).map(q=>({ guideId:item.id, guideTitle:item.document.title, questionId:q.id, lessonId:q.lessonId, prompt:q.prompt, flagged:Boolean(item.state.answers[q.id]?.flagged) })); }); }
  createDraft(body) { const id=randomUUID(); const now=new Date().toISOString(); this.db.prepare('INSERT INTO drafts(id,body,created,updated) VALUES(?,?,?,?)').run(id,JSON.stringify(validateDraft(body)),now,now); return this.draft(id); }
  draft(id) { const row=this.db.prepare('SELECT * FROM drafts WHERE id=?').get(id); if(!row)throw new AppError('not_found',404); return { id, ...JSON.parse(row.body), revision: row.revision, plan: row.plan?JSON.parse(row.plan):null, planRevision:row.plan_revision, selectedSources:row.selected_sources?JSON.parse(row.selected_sources):[], uploads:this.uploads(id), updatedAt:row.updated }; }
  drafts() { return this.db.prepare('SELECT id FROM drafts ORDER BY updated DESC LIMIT 30').all().map(r=>this.draft(r.id)); }
  updateDraft(id, body) { const draft=this.draft(id); const next=validateDraft(body); if(JSON.stringify(next)!==JSON.stringify(validateDraft(draft)))this.db.prepare('UPDATE drafts SET body=?,revision=revision+1,updated=? WHERE id=?').run(JSON.stringify(next),new Date().toISOString(),id); return this.draft(id); }
  setPlan(id, plan, revision) { this.db.prepare('UPDATE drafts SET plan=?,plan_revision=?,selected_sources=?,updated=? WHERE id=?').run(JSON.stringify(plan),revision,JSON.stringify(plan.sources.map(s=>s.id)),new Date().toISOString(),id); return this.draft(id); }
  editPlan(id, plan, selectedSources) { const draft=this.draft(id); if(!draft.plan || draft.revision!==draft.planRevision)throw new AppError('draft_changed'); this.db.prepare('UPDATE drafts SET plan=?,selected_sources=? WHERE id=?').run(JSON.stringify(plan),JSON.stringify(selectedSources),id); return this.draft(id); }
  uploads(draftId) { return this.db.prepare('SELECT id,name,status,metadata,error FROM uploads WHERE draft_id=?').all(draftId).map(r=>({...r,metadata:r.metadata?JSON.parse(r.metadata):null})); }
  upload(id) { const r=this.db.prepare('SELECT * FROM uploads WHERE id=?').get(id); if(!r)throw new AppError('not_found',404); return {...r,metadata:r.metadata?JSON.parse(r.metadata):null,normalized:r.normalized?JSON.parse(r.normalized):null}; }
  addUpload(draftId,id,name,path) { this.draft(draftId); this.transaction(()=>{ this.db.prepare('INSERT INTO uploads(id,draft_id,name,path,status) VALUES(?,?,?,?,?)').run(id,draftId,name,path,'processing'); this.db.prepare('UPDATE drafts SET revision=revision+1 WHERE id=?').run(draftId); }); }
  finishUpload(id,result,error=null) { const upload=this.upload(id);this.transaction(()=>{this.db.prepare('UPDATE uploads SET status=?,metadata=?,normalized=?,error=? WHERE id=?').run(error?'failed':result.metadata.warnings?.length?'partial':'ready',result?JSON.stringify(result.metadata):null,result?JSON.stringify(result):null,error,id);this.db.prepare('UPDATE drafts SET revision=revision+1,updated=? WHERE id=?').run(new Date().toISOString(),upload.draft_id);}); }
  removeUpload(id) { const row=this.upload(id); this.db.prepare('DELETE FROM uploads WHERE id=?').run(id); this.db.prepare('UPDATE drafts SET revision=revision+1 WHERE id=?').run(row.draft_id); }
  createJob(draftId,kind) { if(this.db.prepare("SELECT id FROM jobs WHERE draft_id=? AND status IN ('running','queued')").get(draftId))throw new AppError('job_busy'); const id=randomUUID(),now=new Date().toISOString(); this.db.prepare('INSERT INTO jobs(id,draft_id,kind,status,phase,created,updated) VALUES(?,?,?,?,?,?,?)').run(id,draftId,kind,'queued','queued',now,now); return this.job(id); }
  updateJob(id,values) { const old=this.job(id); this.db.prepare('UPDATE jobs SET status=?,phase=?,result=?,error=?,updated=? WHERE id=?').run(values.status??old.status,values.phase??old.phase,JSON.stringify(values.result??old.result),JSON.stringify(values.error??old.error),new Date().toISOString(),id); return this.job(id); }
  job(id) { const row=this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id); if(!row)throw new AppError('not_found',404); return {...row,result:row.result?JSON.parse(row.result):null,error:row.error?JSON.parse(row.error):null}; }
  jobs() { return this.db.prepare('SELECT id FROM jobs ORDER BY created DESC LIMIT 20').all().map(r=>this.job(r.id)); }
}
