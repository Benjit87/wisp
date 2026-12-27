import { build } from 'esbuild';
import ts from 'typescript';
import path from 'node:path';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { buildLibraryManifest, writeLibraryTypes } from './build-libraries.mjs';

const libraries = await buildLibraryManifest();
const coreEntry = ['export * from "./src/frontend/main.tsx";', ...Object.entries(libraries).map(([specifier, library]) => 'export * as ' + library.namespace + ' from ' + JSON.stringify(specifier) + ';')].join('\n');

await build({
  stdin: { contents: coreEntry, resolveDir: process.cwd(), sourcefile: 'core-entry.ts', loader: 'ts' },
  bundle: true,
  splitting: false,
  format: 'esm',
  platform: 'browser',
  outfile: 'dist/core.js',
  loader: { '.css': 'text' },
  sourcemap: 'inline',
  define: { 'process.env.NODE_ENV': '"development"' },
});

await writeFile('dist/libraries.json', JSON.stringify(libraries));

await build({
  entryPoints: {
    chat: 'src/frontend/agent/chat.tsx',
    editor: 'src/frontend/editor/editor.ts',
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

await writeLibraryTypes();

await build({
  entryPoints: ['src/frontend/runtime/module-worker.ts'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  outfile: 'dist/module-worker.js',
});

const apiDeclarations = {};
const apiProgram = ts.createProgram(['src/frontend/editor/editor-api.ts', 'src/frontend/editor/editor-tools.ts'], {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  declaration: true, emitDeclarationOnly: true, skipLibCheck: true, rootDir: 'src', outDir: 'dist/editor/api-types', strict:true,
});
const emitted = apiProgram.emit(undefined, (file, content) => {
  const relative = path.relative('dist/editor/api-types', file).split(path.sep).join('/');
  apiDeclarations['file:///wisp/' + relative] = content;
});
if (emitted.emitSkipped) throw new Error('Could not generate editor API types');
await writeFile('dist/editor/api-types.json', JSON.stringify(apiDeclarations));
