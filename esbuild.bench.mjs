import { mkdirSync, rmSync } from 'node:fs';
import esbuild from 'esbuild';

rmSync('dist-bench', { recursive: true, force: true });
mkdirSync('dist-bench', { recursive: true });

await esbuild.build({
  entryPoints: ['src/bench/run.ts'],
  bundle: true,
  outfile: 'dist-bench/run.mjs',
  format: 'esm',
  target: 'es2022',
  external: ['gi://*', 'resource://*', 'system'],
});
