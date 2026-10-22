import { build } from 'esbuild';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
await mkdir('dist', { recursive: true });
await build({ entryPoints: ['scripts/helper-entry.mjs'], bundle: true, platform: 'node', target: 'node22.12', format: 'esm', outfile: 'dist/learning-studio-connect.mjs', banner: { js: 'import { createRequire as __studioCreateRequire } from "node:module"; const require = __studioCreateRequire(import.meta.url);' }, legalComments: 'eof', sourcemap: false });
const bytes = await readFile('dist/learning-studio-connect.mjs');
await writeFile('dist/SHA256SUMS', `${createHash('sha256').update(bytes).digest('hex')}  learning-studio-connect.mjs\n`);
const dependencies = ['jose', 'proper-lockfile', 'graceful-fs', 'retry', 'signal-exit'];
let notices = 'Learning Studio connection helper\nIndependent OAuth integration using the documented Sign in with ChatGPT protocol.\n\n';
for (const name of dependencies) {
  let license;
  for (const filename of ['LICENSE.md', 'LICENSE', 'LICENSE.txt', 'License', 'LICENCE']) {
    try { license = await readFile(`node_modules/${name}/${filename}`, 'utf8'); break; } catch {}
  }
  if (!license) throw new Error(`Missing dependency notice for ${name}`);
  notices += `\n--- ${name} ---\n${license}\n`;
}
await writeFile('dist/THIRD_PARTY_NOTICES.txt', notices);
await copyFile('docs/connection-setup.md', 'dist/README.md');
console.log('Built dist/learning-studio-connect.mjs with checksum and dependency notices.');
