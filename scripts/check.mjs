import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
async function check(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = `${directory}/${entry.name}`;
    if (entry.isDirectory()) { await check(filename); continue; }
    if (!/\.(mjs|js)$/.test(filename)) continue;
    const result = spawnSync(process.execPath, ['--check', filename], { encoding: 'utf8' });
    if (result.status !== 0) { process.stderr.write(result.stderr); process.exit(1); }
  }
}
for (const directory of ['src', 'scripts', 'shared', 'test']) await check(directory);
console.log('JavaScript syntax checks passed.');
