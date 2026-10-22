import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexClient } from '../src/codex.js';
import { publicError } from '../src/errors.js';
const directory = await mkdtemp(join(tmpdir(), 'studio-runtime-check-')); let client;
try {
  // A deliberately invalid non-credential value: this check never starts a turn.
  client = await CodexClient.start({ accessToken: 'learning-studio-noncredential-runtime-check', directory });
  const response = await client.request('config/read', { includeLayers: false });
  console.log(JSON.stringify({ initialized: true, appIdentityAccepted: true, provider: response.config?.model_provider, search: response.config?.web_search, approvalPolicy: response.config?.approval_policy, inferenceRequested: false }, null, 2));
} catch (error) { console.error(JSON.stringify(publicError(error))); process.exitCode = 1; }
finally { await client?.close(); await rm(directory, { recursive: true, force: true }); }
