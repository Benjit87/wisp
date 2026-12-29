import { ModuleCompiler } from '../src/backend/compiler/compiler';
import { SnapshotSourceProvider } from '../src/backend/storage/snapshot';
import { HOME_PAGE } from '../src/shared/pages/page';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import {
  output,
  demo,
  chatHTML,
  coreVersion,
  editorHTML,
  html,
  sharedCode,
  sourceMode,
  workspaceTemplate,
} from '../src/backend/site';
import { sharedModules } from '../src/backend/compiler/module-registry';

const root = output + '/static';
await rm(root, { recursive: true, force: true });
await mkdir(root + '/__shared', { recursive: true });
await cp(output + '/editor', root + '/editor-assets', { recursive: true });
for (const file of ['core.js', 'llms.txt', 'favicon.svg']) {
  await cp(file === 'core.js' ? output + '/core.js' : file, root + '/' + file);
}
let index = html;
if (demo) {
  const sources = await workspaceTemplate();
  const compiler = new ModuleCompiler(
    new SnapshotSourceProvider(sources, HOME_PAGE),
    '/static-pages/' + coreVersion + '/',
    'static/',
    coreVersion,
    (prefix, file) => prefix + file + '.js'
  );
  const entry = await compiler.compile(HOME_PAGE);
  for (const [url, code] of Object.entries(compiler.getCompiledOutputs())) {
    await mkdir(root + url.slice(0, url.lastIndexOf('/')), { recursive: true });
    await writeFile(root + url, code);
  }
  index = html.replace('<html ', `<html data-static-home="${entry}" `);
  await cp(output + '/module-worker.js', root + '/wisp-module-worker.js');
  await writeFile(root + '/__workspace-template', JSON.stringify(sources));
}
await writeFile(root + '/index.html', index);
await writeFile(root + '/chat.html', chatHTML);
await writeFile(root + '/editor.html', editorHTML);
await writeFile(root + '/__source-mode', JSON.stringify({ mode: sourceMode, coreVersion }));
for (const name of new Set(sharedModules.values())) {
  await writeFile(root + '/__shared/' + name + '.js', sharedCode(name)!);
}
