import { retrievedUrls } from '../src/guide.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeAttachment } from '../src/attachments.js';
import { validateGuide } from '../src/guide.js';
import { runProbe } from '../src/probe.js';
import { StudioError } from '../src/errors.js';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

function sample() {
  return { title: 'Synthetic test guide', summary: 'A fixture, not researched content.', objectives: ['One objective', 'Another objective'], sources: [{ id: 'source-1', kind: 'web', title: 'Primary source fixture', locator: 'https://example.com/primary' }], lessons: [1,2].map(n => ({ id: `lesson-${n}`, title: `Lesson ${n}`, explanation: 'A small explanation.', claims: [{ text: 'A test claim.', sourceIds: ['source-1'] }], visual: { type: 'sequence', caption: 'A test sequence.', steps: ['First', 'Second'] }, question: { prompt: 'What happens first?', choices: ['First', 'Second'], correctIndex: 0, feedback: 'First precedes second.' } })) };
}
const retrieval = [{ id: 'search-1', type: 'webSearch', action: { type: 'openPage', url: 'https://example.com/primary' } }];

test('guide rejects malformed JSON, unknown source IDs, invalid answers and invented retrieval', () => {
  assert.equal(validateGuide(JSON.stringify(sample()), { research: true, items: retrieval }).lessons.length, 2);
  assert.throws(() => validateGuide('partial JSON'), { code: 'invalid_guide' });
  for (const mutate of [g => g.lessons[0].claims[0].sourceIds.push('missing'), g => g.lessons[0].question.correctIndex = 3, g => g.lessons.push(g.lessons[0]), g => g.extraScript = 'run this']) {
    const guide = sample(); mutate(guide); assert.throws(() => validateGuide(JSON.stringify(guide)), { code: 'invalid_guide' });
  }
  assert.throws(() => validateGuide(JSON.stringify(sample()), { research: true, items: [{ type: 'webSearch', query: 'some query' }] }), { code: 'research_unverified' });
  const uncited = sample(); uncited.lessons[0].claims[0].sourceIds = [];
  assert.throws(() => validateGuide(JSON.stringify(uncited), { research: true, items: retrieval }), { code: 'research_unverified' });
});

test('attachments preserve input provenance, reject binary text and detect scanned PDF', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-attachment-test-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, 'notes.md'); await writeFile(filename, '# A test\nSome notes.');
  const text = await normalizeAttachment(filename);
  assert.equal(text.metadata.kind, 'document'); assert.equal(text.metadata.sha256.length, 64); assert.ok(text.input.text.includes('Some notes.'));
  await writeFile(filename, Buffer.from([0xff, 0xfe, 0])); await assert.rejects(normalizeAttachment(filename), { code: 'attachment_invalid' });
  const pdf = join(directory, 'scan.pdf'); await writeFile(pdf, '%PDF-1.4\nsynthetic');
  await assert.rejects(normalizeAttachment(pdf, 1, async command => command === 'pdfinfo' ? 'Pages: 1' : ''), { code: 'pdf_needs_ocr' });
  const unknown = join(directory, 'file.docx'); await writeFile(unknown, 'synthetic'); await assert.rejects(normalizeAttachment(unknown), { code: 'attachment_unsupported' });
});

test('real Poppler extraction and native-image payload preserve the supplied fixtures', async t => {
  if (spawnSync('pdftotext', ['-v'], { stdio: 'ignore' }).status !== 0) { t.skip('Poppler is not installed'); return; }
  const pdf = await normalizeAttachment(fileURLToPath(new URL('../fixtures/sample-notes.pdf', import.meta.url)));
  assert.equal(pdf.metadata.pages, 1); assert.ok(pdf.input.text.includes('Evaporation')); assert.ok(pdf.input.text.includes('Condensation'));
  const image = await normalizeAttachment(fileURLToPath(new URL('../fixtures/color-order.png', import.meta.url)));
  assert.equal(image.input.type, 'image'); assert.ok(image.input.url.startsWith('data:image/png;base64,')); assert.equal(image.metadata.kind, 'image');
});

test('probe saves no guide after a failed or invalid generation and records the safe failure', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-job-test-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const store = { locked: fn => fn({}) }; const oauth = { access: async () => ({ tokens: { accessToken: 'synthetic' } }) };
  for (const mode of ['failed', 'invalid', 'complete']) {
    await (mode === 'complete' ? assert.doesNotReject : assert.rejects)(runProbe({ store, oauth, topic: 'a synthetic topic', directory, discoverModels: async () => [{ slug: 'test-model' }], createClient: async () => ({ startThread: async () => 'synthetic-thread', close: async () => {}, runTurn: async () => { if (mode === 'failed') throw new StudioError('generation_failed'); return { text: mode === 'invalid' ? '{}' : JSON.stringify(sample()), turnId: 'synthetic-turn', items: retrieval }; } }) }));
  }
  const jobs = await readdir(join(directory, 'probes')); let guides = 0; let failures = 0;
  for (const job of jobs) {
    const entries = await readdir(join(directory, 'probes', job)); if (entries.includes('guide.json')) guides++;
    const report = JSON.parse(await readFile(join(directory, 'probes', job, 'report.json'), 'utf8')); if (report.status === 'failed') failures++;
    assert.equal(JSON.stringify(report).includes('synthetic-private-token'), false);
  }
  assert.equal(guides, 1); assert.equal(failures, 2);
});

test('owner cancellation during the lifecycle check is not recorded as a passed test', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-lifecycle-test-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const controller = new AbortController(); let turns = 0;
  const client = { startThread: async () => 'test-thread', resumeThread: async () => 'test-thread', close: async () => {}, runTurn: async ({ signal }) => {
    if (++turns === 1) return { text: JSON.stringify(sample()), turnId: 'test-turn', items: retrieval };
    if (turns === 2) return { text: 'RESUMED' };
    controller.abort(); assert.equal(signal.aborted, true); throw new StudioError('generation_cancelled');
  } };
  await assert.rejects(runProbe({ store: { locked: fn => fn({}) }, oauth: { access: async () => ({ tokens: { accessToken: 'test' } }) }, topic: 'test', lifecycle: true, directory, signal: controller.signal, createClient: async () => client, discoverModels: async () => [{ slug: 'test-model' }] }), { code: 'generation_cancelled' });
  const [job] = await readdir(join(directory, 'probes'));
  const report = JSON.parse(await readFile(join(directory, 'probes', job, 'report.json'), 'utf8'));
  assert.equal(report.status, 'cancelled'); assert.equal(report.checks.cancellation, 'not-run');
});


test('batched page opens count every returned page, while search discovery and untrusted text do not prove retrieval',()=>{
  const first='https://example.com/one',second='https://example.com/two';
  const opened=retrievedUrls([{type:'webSearch',action:{type:'openPage',url:first},results:[{url:first},{url:second}]}]);assert.deepEqual([...opened],[first,second]);
  const discovered=retrievedUrls([{type:'webSearch',action:{type:'search',query:'anything'},results:[{url:first},{url:second}]},{type:'agentMessage',text:'Opened '+first},{type:'dynamicToolCall',tool:'exec',contentItems:[{text:'Source: open('+second+')'}]}]);assert.equal(discovered.size,0);
  assert.equal(retrievedUrls([{type:'webSearch',action:{type:'openPage',url:'https://user:pass@example.com/secret'},results:[{url:'file:///etc/passwd'},{url:'http://example.com/unsafe'}]}]).size,0);
});
