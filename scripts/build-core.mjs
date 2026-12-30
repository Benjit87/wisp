import { build } from 'esbuild';
import ts from 'typescript';
import path from 'node:path';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { buildLibraryManifest, writeLibraryTypes } from './build-libraries.mjs';

const demo = process.argv.includes('--sandbox');
const output = demo ? 'dist/sandbox' : 'dist';
const routes = demo
  ? (await import('../src/sandbox/routes.ts')).sandboxRoutes
  : (await import('../src/frontend/router/routes.ts')).selfHostedRoutes;
await mkdir(output, {recursive:true});
await writeFile(output + '/routes.json', JSON.stringify(routes));
const plugins = demo ? [{
  name: 'sandbox-services',
  setup(builder) {
    builder.onResolve({filter: /\/services$/}, args => {
      if (path.resolve(args.resolveDir, args.path) === path.resolve('src/frontend/services')) {
        return {path: path.resolve('src/sandbox/services.ts')};
      }
    });
  },
}] : [];
const libraries = await buildLibraryManifest();
const coreEntry = [demo ? 'export * from "./src/sandbox/main.tsx";' : 'export * from "./src/frontend/main.tsx";', ...Object.entries(libraries).map(([specifier, library]) => 'export * as ' + library.namespace + ' from ' + JSON.stringify(specifier) + ';')].join('\n');

await build({
  stdin: { contents: coreEntry, resolveDir: process.cwd(), sourcefile: 'core-entry.ts', loader: 'ts' },
  plugins, bundle: true,
  splitting: false,
  format: 'esm',
  platform: 'browser',
  outfile: output + '/core.js',
  loader: { '.css': 'text' },
  sourcemap: 'inline',
  define: { 'process.env.NODE_ENV': '"development"' },
});

await writeFile(output + '/libraries.json', JSON.stringify(libraries));
if (demo) await writeFile('dist/libraries.json', JSON.stringify(libraries), {flag:'wx'}).catch(error => {
  if (error.code !== 'EEXIST') throw error;
});

await build({
  entryPoints: {
    ...(!demo && { portal: 'src/frontend/design/portal.tsx' }),
    chat: 'src/frontend/agent/chat.tsx',
    editor: 'src/frontend/editor/editor.ts',
    'editor.worker': 'node_modules/monaco-editor/esm/vs/editor/editor.worker.js',
    'ts.worker': 'node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js',
    'css.worker': 'node_modules/monaco-editor/esm/vs/language/css/css.worker.js',
  },
  plugins, bundle: true,
  format: 'esm',
  splitting: true,
  outdir: output + '/editor',
  loader: { '.ttf': 'file', '.woff2': 'file' },
  platform: 'browser',
});

await mkdir(output + '/editor/types', { recursive: true });
for (const [source, target] of [
  ['node_modules/@types/react/index.d.ts', 'react.d.ts'],
  ['node_modules/@types/react/global.d.ts', 'global.d.ts'],
  ['node_modules/@types/react/jsx-runtime.d.ts', 'jsx-runtime.d.ts'],
  ['node_modules/csstype/index.d.ts', 'csstype.d.ts'],
]) {
  await copyFile(source, output + '/editor/types/' + target);
}

await writeLibraryTypes(output);

if (demo) await build({
  entryPoints: ['src/sandbox/module-worker.ts'],
  plugins, bundle: true,
  format: 'iife',
  platform: 'browser',
  outfile: output + '/module-worker.js',
});

const apiDeclarations = {};
const apiProgram = ts.createProgram(['src/frontend/editor/editor-api.ts', 'src/frontend/editor/editor-tools.ts'], {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  declaration: true, emitDeclarationOnly: true, skipLibCheck: true, rootDir: 'src', outDir: output + '/editor/api-types', strict:true,
});
const emitted = apiProgram.emit(undefined, (file, content) => {
  const relative = path.relative(output + '/editor/api-types', file).split(path.sep).join('/');
  apiDeclarations['file:///wisp/' + relative] = content;
});
if (emitted.emitSkipped) throw new Error('Could not generate editor API types');
await writeFile(output + '/editor/api-types.json', JSON.stringify(apiDeclarations));
