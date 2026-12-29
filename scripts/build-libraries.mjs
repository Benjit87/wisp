import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { libraries } from '../src/shared/library.ts';

const require = createRequire(import.meta.url);
const options = {
  bundle: true,
  format: 'esm',
  platform: 'browser',
  write: false,
  metafile: true,
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"development"' },
};

export async function buildLibraryManifest() {
  const manifest = {};
  for (const [index, specifier] of [...new Set(libraries)].entries()) {
    const literal = JSON.stringify(specifier);
    const probe = await build({
      ...options,
      stdin: { contents: 'export * from ' + literal, resolveDir: process.cwd() },
      outfile: 'probe.js',
    });
    const names = Object.values(probe.metafile.outputs)[0].exports.filter(name => name !== 'default');
    // CommonJS exports can be assigned dynamically and are absent from an ESM export-star probe.
    const entry = probe.metafile.inputs['<stdin>']?.imports[0]?.path;
    if (entry && probe.metafile.inputs[entry]?.format === 'cjs') {
      try {
        const namespace = require(path.resolve(entry));
        names.push(...Object.keys(namespace ?? {}).filter(name => name !== 'default' && name !== '__esModule'));
      } catch {
        // Browser-only CommonJS modules may require DOM APIs at evaluation time.
        // Their default import remains available through esbuild's interop.
      }
    }
    let defaultExport = false;
    try {
      const result = await build({
        ...options,
        stdin: { contents: 'export { default } from ' + literal, resolveDir: process.cwd() },
        outfile: 'probe.js',
      });
      defaultExport = !result.warnings.some(warning => warning.id === 'import-is-undefined');
    } catch (error) {
      if (!error.errors?.every(item => item.text.includes('No matching export'))) throw error;
    }
    manifest[specifier] = { id: 'library-' + index, namespace: '__wisp_library_' + index, names: [...new Set(names)], defaultExport, defaultProperty: true };
  }
  return manifest;
}

export async function writeLibraryTypes(output = 'dist') {
  const compilerOptions = { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, skipLibCheck: true, types: [] };
  const containingFile = path.resolve('src/shared/library.ts');
  const roots = libraries.map(specifier => ts.resolveModuleName(specifier, containingFile, compilerOptions, ts.sys).resolvedModule?.resolvedFileName).filter(Boolean);
  const program = ts.createProgram(roots, compilerOptions);
  const declarations = {};
  const packageFiles = new Set();
  for (const source of program.getSourceFiles()) {
    const relative = path.relative(process.cwd(), source.fileName).split(path.sep).join('/');
    if (source.isDeclarationFile && relative.startsWith('node_modules/') && !relative.startsWith('node_modules/typescript/lib/')) {
      declarations['file:///' + relative] = source.text;
      const segments = relative.split('/');
      for (let index = 0; index < segments.length - 1; index++) {
        if (segments[index] !== 'node_modules') continue;
        const end = index + (segments[index + 1]?.startsWith('@') ? 3 : 2);
        packageFiles.add(segments.slice(0, end).join('/') + '/package.json');
      }
    }
  }
  for (const file of packageFiles) {
    try { declarations['file:///' + file] = await readFile(file, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  await writeFile(output + '/editor/library-types.json', JSON.stringify(declarations));
}
