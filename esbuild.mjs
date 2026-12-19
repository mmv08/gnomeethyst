import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import esbuild from 'esbuild';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });

await esbuild.build({
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  format: 'esm',
  target: 'es2022',
  external: ['gi://*', 'resource://*'],
});

copyFileSync('metadata.json', 'dist/metadata.json');
