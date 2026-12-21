import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';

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

await build({
  entryPoints: {
    editor: 'src/editor/editor.ts',
    'editor.worker': 'node_modules/monaco-editor/esm/vs/editor/editor.worker.js',
    'ts.worker': 'node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js',
    'css.worker': 'node_modules/monaco-editor/esm/vs/language/css/css.worker.js',
  },
  bundle: true,
  format: 'esm',
  splitting: true,
  outdir: 'dist/editor',
  loader: { '.ttf': 'file', '.woff2': 'file' },
  platform: 'browser',
});

await mkdir('dist/editor/types', { recursive: true });
for (const [source, target] of [
  ['node_modules/@types/react/index.d.ts', 'react.d.ts'],
  ['node_modules/@types/react/global.d.ts', 'global.d.ts'],
  ['node_modules/@types/react/jsx-runtime.d.ts', 'jsx-runtime.d.ts'],
  ['node_modules/csstype/index.d.ts', 'csstype.d.ts'],
]) {
  await copyFile(source, 'dist/editor/types/' + target);
}
