import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import esbuild from 'esbuild';

const testDir = 'src/tests';
const entryPoints = readdirSync(testDir)
  .filter((file) => file.endsWith('.test.ts'))
  .map((file) => join(testDir, file));

rmSync('dist-tests', { recursive: true, force: true });
mkdirSync('dist-tests', { recursive: true });

await esbuild.build({
  entryPoints,
  bundle: true,
  outdir: 'dist-tests',
  outExtension: { '.js': '.mjs' },
  format: 'esm',
  platform: 'node',
  target: 'node24',
  external: ['node:*'],
});
