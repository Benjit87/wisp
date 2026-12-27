import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isHomeSource } from '../shared/page-source';
import { FileSystemSourceProvider } from './hmr/source-provider';
import { aliases } from './compiler/module-registry';
import './compiler/libraries';

export const sourceMode = process.env.WISP_SOURCE_PROVIDER ?? 'indexeddb';
if (sourceMode !== 'filesystem' && sourceMode !== 'indexeddb') throw new Error('Invalid WISP_SOURCE_PROVIDER: ' + sourceMode);
export const filesystemMode = sourceMode === 'filesystem';
export const coreCode = await readFile('dist/core.js', 'utf8').catch(cause => {
  if (cause.code === 'ENOENT') {
    throw new Error('Core bundle is missing. Run npm run build before starting the server.');
  }
  throw cause;
});
export const coreVersion = createHash('sha256').update(coreCode).digest('hex').slice(0, 16);
export const coreURL = '/core.js?v=' + coreVersion;


export function sharedCode(name: string) {
  if (name === 'core') return `export * from ${JSON.stringify(coreURL)};`;
  const alias = aliases[name];
  if (!alias) return undefined;
  return [
    `import { ${alias.namespace} as namespace } from ${JSON.stringify(coreURL)};`,
    ...alias.names.map((name, index) => `const value${index} = namespace[${JSON.stringify(name)}]; export { value${index} as ${JSON.stringify(name)} };`),
    alias.defaultExport ? (alias.defaultProperty ? 'export default namespace.default;' : 'export default namespace;') : '',
  ].join('\n');
}

export const html = `<!doctype html><html lang="en" data-source-mode="${sourceMode}" data-core-version="${coreVersion}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><title>Project Wisp</title><div id="root"></div><script type="module" src="${coreURL}"></script></html>`;
export const editorHTML = '<!doctype html><html data-core-version="' + coreVersion + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><title>Wisp Editor</title><link rel="stylesheet" href="/editor-assets/editor.css"></head><body><div id="editor-root"></div><script type="module" src="/editor-assets/editor.js"></script></body></html>';

export async function workspaceTemplate() {
  const template = new FileSystemSourceProvider();
  const files = await template.listFiles('');
  const sources = Object.fromEntries(await Promise.all(files.filter(file => isHomeSource(file) && /\.(tsx?|jsx?|css)$/.test(file)).map(async file => [file, await template.readFile(file)])));
  return sources;
}

export const chatHTML = `<!doctype html><html lang="en" data-source-mode="${sourceMode}" data-core-version="${coreVersion}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="/favicon.svg"><title>Wisp Chat</title><link rel="stylesheet" href="/editor-assets/chat.css"></head>
<body><div id="chat"></div><script type="module" src="/editor-assets/chat.js"></script></body></html>`;
