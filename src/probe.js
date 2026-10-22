import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CodexClient } from './codex.js';
import { normalizeAttachments } from './attachments.js';
import { listModels } from './models.js';
import { guideInstructions, guideSchema, validateGuide, retrievedUrls } from './guide.js';
import { dataDirectory, preparePrivateDirectory, writePrivateJson } from './store.js';
import { StudioError, publicError } from './errors.js';

export async function runProbe({ store, oauth, topic, files = [], research = false, model, lifecycle = false, signal, directory = dataDirectory(), onProgress = () => {}, createClient = options => CodexClient.start(options), discoverModels = listModels }) {
  if (typeof topic !== 'string' || !topic.trim() || topic.length > 3000) throw new StudioError('invalid_arguments');
  const attachments = await normalizeAttachments(files);
  return store.locked(async locked => {
    let connection = await oauth.access(locked);
    const models = await discoverModels(connection);
    const selected = model ? models.find(item => item.slug === model) : models[0];
    if (!selected) throw new StudioError('model_unavailable');
    const jobDirectory = join(directory, 'probes', randomUUID()); await preparePrivateDirectory(jobDirectory);
    const reportPath = join(jobDirectory, 'report.json');
    const report = { version: 1, status: 'running', startedAt: new Date().toISOString(), model: selected.slug, researchRequested: research, attachments: attachments.map(a => a.metadata), checks: { completedInference: false, validGuide: false, webRetrieval: false, resume: 'not-run', cancellation: 'not-run' } };
    await writePrivateJson(reportPath, report);
    let client;
    try {
      onProgress('starting'); client = await createClient({ accessToken: connection.tokens.accessToken, directory: jobDirectory, research });
      const threadId = await client.startThread(selected.slug, guideInstructions); report.threadId = threadId;
      const input = [{ type: 'text', text: JSON.stringify({ topic, research: research ? 'Research using live web search and open supporting pages from reliable sources. Cite retrieved pages in each claim.' : 'Create a small guide. Do not claim live web verification.', attachments: report.attachments }) }, ...attachments.map(a => a.input)];
      const result = await client.runTurn({ threadId, input, outputSchema: guideSchema, signal, onProgress });
      report.checks.completedInference = true;
      const guide = validateGuide(result.text, { research, items: result.items, attachments: report.attachments });
      report.checks.validGuide = true; report.checks.webRetrieval = retrievedUrls(result.items).size > 0;
      report.openedSources = [...retrievedUrls(result.items)]; report.turnId = result.turnId;
      // Save only after terminal completion, schema checks and source-reference checks.
      await writePrivateJson(join(jobDirectory, 'guide.json'), guide);
      if (lifecycle) {
        await client.close(); connection = await oauth.access(locked);
        client = await createClient({ accessToken: connection.tokens.accessToken, directory: jobDirectory, research: false });
        await client.resumeThread(threadId);
        const followup = await client.runTurn({ threadId, input: [{ type: 'text', text: 'Reply with exactly RESUMED.' }], signal, onProgress });
        report.checks.resume = followup.text.trim() === 'RESUMED' ? 'passed' : 'failed';
        const controller = new AbortController(); const forward = () => controller.abort(); signal?.addEventListener('abort', forward, { once: true });
        const timer = setTimeout(() => controller.abort(), 500);
        try {
          await client.runTurn({ threadId, input: [{ type: 'text', text: 'Draft a detailed 20-lesson learning curriculum about this topic. Include an example, exercise and feedback per lesson.' }], signal: controller.signal, onProgress });
          report.checks.cancellation = 'inconclusive-completed-before-cancel';
        } catch (error) { if (signal?.aborted) throw new StudioError('generation_cancelled'); if (error.code !== 'generation_cancelled') throw error; report.checks.cancellation = 'passed'; }
        finally { clearTimeout(timer); signal?.removeEventListener('abort', forward); }
      }
      report.status = lifecycle && (report.checks.resume !== 'passed' || report.checks.cancellation !== 'passed') ? 'checks-incomplete' : 'completed';
      return { reportPath, guidePath: join(jobDirectory, 'guide.json'), checks: report.checks, status: report.status };
    } catch (error) { report.status = signal?.aborted ? 'cancelled' : 'failed'; report.error = publicError(error); throw error; }
    finally { await client?.close(); report.finishedAt = new Date().toISOString(); await writePrivateJson(reportPath, report); }
  });
}
