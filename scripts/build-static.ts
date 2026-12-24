import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { coreVersion, editorHTML, filesystemMode, html, sharedCode, sourceMode, workspaceTemplate } from '../src/hmr/site';
import { sharedModules } from '../src/hmr/shared';

const root = 'dist/static';
await rm(root, { recursive: true, force: true });
await mkdir(root + '/__shared', { recursive: true });
await cp('dist/editor', root + '/editor-assets', { recursive: true });
for (const file of ['core.js', 'llms.txt']) {
  await cp(file === 'core.js' ? 'dist/core.js' : file, root + '/' + file);
}
await writeFile(root + '/index.html', html);
await writeFile(root + '/editor.html', editorHTML);
await writeFile(root + '/__source-mode', JSON.stringify({ mode: sourceMode, coreVersion }));
for (const name of new Set(sharedModules.values())) {
  await writeFile(root + '/__shared/' + name + '.js', sharedCode(name)!);
}
if (!filesystemMode) {
  await cp('dist/module-worker.js', root + '/wisp-module-worker.js');
  await writeFile(root + '/__workspace-template', JSON.stringify(await workspaceTemplate()));
}
