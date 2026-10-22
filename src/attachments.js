import { lstat, readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { StudioError } from './errors.js';

const textExtensions = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.yaml', '.yml', '.js', '.ts', '.py', '.sql', '.html', '.css', '.toml', '.xml']);
const MAX_BYTES = 8 * 1024 * 1024;

export async function runDocumentTool(command, args, bytes, maxBytes = 512_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    let size = 0; const output = []; let settled = false;
    const finish = (error, value) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(value); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(new StudioError('attachment_invalid')); }, 15_000);
    child.stdout.on('data', chunk => { size += chunk.length; if (size > maxBytes) { child.kill('SIGKILL'); finish(new StudioError('attachment_invalid')); } else output.push(chunk); });
    child.stderr.resume(); child.stdin.on('error', () => {});
    child.once('error', error => finish(new StudioError(error.code === 'ENOENT' ? 'pdf_tool_required' : 'attachment_invalid')));
    child.once('exit', code => finish(code === 0 ? null : new StudioError('attachment_invalid'), Buffer.concat(output).toString('utf8')));
    child.stdin.end(bytes);
  });
}
function imageMime(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
export async function normalizeAttachment(filename, index = 1, documentTool = runDocumentTool) {
  const info = await lstat(filename).catch(() => { throw new StudioError('attachment_invalid'); });
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES || !info.size) throw new StudioError('attachment_invalid');
  const bytes = await readFile(filename); const extension = extname(filename).toLowerCase();
  const metadata = { id: `input-${index}`, name: basename(filename).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 180), sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  let text;
  if (textExtensions.has(extension)) {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new StudioError('attachment_invalid'); }
    if (text.includes('\0')) throw new StudioError('attachment_invalid');
  } else if (extension === '.pdf') {
    if (bytes.toString('ascii', 0, 5) !== '%PDF-') throw new StudioError('attachment_invalid');
    const details = await documentTool('pdfinfo', ['-'], bytes);
    const count = Number(details.match(/^Pages:\s+(\d+)/m)?.[1]);
    if (!count || count > 30) throw new StudioError('attachment_invalid');
    text = await documentTool('pdftotext', ['-layout', '-enc', 'UTF-8', '-', '-'], bytes);
    if (!text.trim()) throw new StudioError('pdf_needs_ocr');
    metadata.pages = count;
  } else if (['.png', '.jpg', '.jpeg', '.webp'].includes(extension)) {
    const mime = imageMime(bytes);
    if (!mime || (extension === '.png' && mime !== 'image/png') || (['.jpg','.jpeg'].includes(extension) && mime !== 'image/jpeg') || (extension === '.webp' && mime !== 'image/webp')) throw new StudioError('attachment_invalid');
    return { metadata: { ...metadata, kind: 'image', mime }, input: { type: 'image', url: `data:${mime};base64,${bytes.toString('base64')}` } };
  } else throw new StudioError('attachment_unsupported');
  if (!text.trim() || text.length > 100_000) throw new StudioError('attachment_invalid');
  return { metadata: { ...metadata, kind: 'document', characters: text.length }, input: { type: 'text', text: JSON.stringify({ sourceId: metadata.id, name: metadata.name, content: text }) } };
}

export async function normalizeAttachments(paths) {
  if (paths.length > 5) throw new StudioError('attachment_invalid');
  const result = []; for (let index = 0; index < paths.length; index++) result.push(await normalizeAttachment(paths[index], index + 1));
  const total = result.reduce((sum, item) => sum + item.metadata.bytes, 0);
  if (total > 16 * 1024 * 1024 || result.filter(a => a.metadata.kind === 'image').length > 3) throw new StudioError('attachment_invalid');
  return result;
}
