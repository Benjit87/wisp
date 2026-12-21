import { build } from 'esbuild';

await build({
  entryPoints: ['src/core/index.tsx'],
  bundle: true,
  splitting: false,
  format: 'esm',
  platform: 'browser',
  outfile: 'dist/core.js',
  sourcemap: 'inline',
  define: { 'process.env.NODE_ENV': '"development"' },
});
