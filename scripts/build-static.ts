import { ModuleCompiler } from '../src/backend/compiler/compiler';
import { BrowserSourceProvider } from '../src/backend/hmr/source-provider';
import { HOME_PAGE } from '../src/shared/page-source';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { chatHTML, coreVersion, editorHTML, filesystemMode, html, sharedCode, sourceMode, workspaceTemplate } from '../src/backend/site';
import { sharedModules } from '../src/backend/compiler/module-registry';

const root = 'dist/static';
await rm(root, { recursive: true, force: true });
await mkdir(root + '/__shared', { recursive: true });
await cp('dist/editor', root + '/editor-assets', { recursive: true });
for (const file of ['core.js', 'llms.txt', 'favicon.svg']) {
  await cp(file === 'core.js' ? 'dist/core.js' : file, root + '/' + file);
}
const sources = await workspaceTemplate();
const compiler = new ModuleCompiler(new BrowserSourceProvider(sources, HOME_PAGE),
  '/static-pages/' + coreVersion + '/', 'static/', coreVersion,
  (prefix, file) => prefix + file + '.js');
const entry = await compiler.compile(HOME_PAGE);
for (const [url, code] of Object.entries(compiler.getCompiledOutputs())) {
  await mkdir(root + url.slice(0, url.lastIndexOf('/')), { recursive: true });
  await writeFile(root + url, code);
}
await writeFile(root + '/index.html', html.replace('<html ', `<html data-static-home="${entry}" `));
await writeFile(root + '/chat.html', chatHTML);
await writeFile(root + '/editor.html', editorHTML);
await writeFile(root + '/__source-mode', JSON.stringify({ mode: sourceMode, coreVersion }));
for (const name of new Set(sharedModules.values())) {
  await writeFile(root + '/__shared/' + name + '.js', sharedCode(name)!);
}
if (!filesystemMode) {
  await cp('dist/module-worker.js', root + '/wisp-module-worker.js');
  await writeFile(root + '/__workspace-template', JSON.stringify(sources));
}
