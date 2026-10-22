import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import lockfile from 'proper-lockfile';
import { StudioError } from './errors.js';

export const configDirectory = () => join(homedir(), '.config', 'learning-studio');
export const dataDirectory = () => join(homedir(), '.local', 'share', 'learning-studio');
const posix = process.platform !== 'win32';
function privateInfo(info, directory) {
  if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile()) ||
      (posix && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid()))) throw new StudioError('storage_invalid');
}
export async function preparePrivateDirectory(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  privateInfo(await lstat(directory), true);
}
export async function readPrivateJson(filename) {
  let handle;
  try {
    privateInfo(await lstat(filename), false);
    handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const info = await handle.stat(); privateInfo(info, false);
    if (info.size > 512_000) throw new StudioError('storage_invalid');
    return JSON.parse(await handle.readFile('utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw new StudioError('storage_invalid');
  } finally { await handle?.close(); }
}
export async function writePrivateJson(filename, value) {
  const temporary = `${filename}.${randomUUID()}.tmp`;
  let handle;
  try {
    const existing = await lstat(filename).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (existing) privateInfo(existing, false);
    handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
    await handle.writeFile(JSON.stringify(value, null, 2) + '\n', 'utf8');
    await handle.sync(); await handle.close(); handle = null;
    await rename(temporary, filename);
  } catch { throw new StudioError('storage_failed'); }
  finally { await handle?.close(); await rm(temporary, { force: true }); }
}
export function validateRegistration(record) {
  if (!record || record.version !== 1 || record.app !== 'learning-studio' ||
      typeof record.clientId !== 'string' || !/^oaiapp_[A-Za-z0-9_-]{1,200}$/.test(record.clientId) ||
      !['registered', 'connected', 'identity_only', 'reauth_required', 'disconnected', 'transferred'].includes(record.status) ||
      !Array.isArray(record.scopes) || !record.scopes.every(s => typeof s === 'string')) throw new StudioError('storage_invalid');
  if (record.subject !== undefined && (typeof record.subject !== 'string' || !record.subject)) throw new StudioError('storage_invalid');
  if (record.tokens) validateTokens(record.tokens);
  if (record.status === 'connected' && (!record.subject || !record.tokens)) throw new StudioError('storage_invalid');
  return record;
}
export function validateTokens(tokens) {
  if (!tokens || typeof tokens.accessToken !== 'string' || !tokens.accessToken ||
      typeof tokens.refreshToken !== 'string' || !tokens.refreshToken ||
      typeof tokens.idToken !== 'string' || !tokens.idToken ||
      !Number.isSafeInteger(tokens.expiresAt) || tokens.expiresAt <= 0) throw new StudioError('invalid_token_response');
  return tokens;
}

export class ConnectionStore {
  constructor(directory = configDirectory()) { this.directory = resolve(directory); this.filename = join(this.directory, 'auth.json'); }
  async locked(action) {
    await preparePrivateDirectory(this.directory);
    let release;
    try {
      release = await lockfile.lock(this.directory, { realpath: false, lockfilePath: join(this.directory, '.connection.lock'), retries: 0, stale: 120_000, update: 10_000 });
    } catch { throw new StudioError('connection_busy'); }
    try { return await action(this); } finally { await release(); }
  }
  async read() { const record = await readPrivateJson(this.filename); return record ? validateRegistration(record) : null; }
  async write(record) { await writePrivateJson(this.filename, validateRegistration(record)); }
  async hostId() {
    const filename = join(this.directory, 'host.json');
    const existing = await readPrivateJson(filename);
    if (existing) {
      if (!/^urn:uuid:[0-9a-f-]{36}$/.test(existing.id ?? '')) throw new StudioError('storage_invalid');
      return existing.id;
    }
    const id = `urn:uuid:${randomUUID()}`;
    await writePrivateJson(filename, { version: 1, id }); return id;
  }
}
