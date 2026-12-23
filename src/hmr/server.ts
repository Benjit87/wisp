import { discoverPageRoutes, isPageName } from '../core/routes';
import { assertHomeFile, isHomeSource } from '../core/page-source';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { FileSystemSourceProvider } from './source-provider';
import { compileBrowserPage } from './workspaces';
import { WebSocketServer, WebSocket } from 'ws';
import { ModuleCompiler } from './compiler';
import { aliases, configureLibraries, type LibraryManifest } from './shared';

const sourceMode = process.env.WISP_SOURCE_PROVIDER ?? 'indexeddb';
if (sourceMode !== 'filesystem' && sourceMode !== 'indexeddb') throw new Error('Invalid WISP_SOURCE_PROVIDER: ' + sourceMode);
const filesystemMode = sourceMode === 'filesystem';
const coreCode = await readFile('dist/core.js', 'utf8').catch(cause => {
  if (cause.code === 'ENOENT') {
    throw new Error('Core bundle is missing. Run npm run build before starting the server.');
  }
  throw cause;
});
configureLibraries(JSON.parse(await readFile('dist/libraries.json', 'utf8')) as LibraryManifest);
const coreVersion = createHash('sha256').update(coreCode).digest('hex').slice(0, 16);
const coreURL = '/core.js?v=' + coreVersion;


function sharedCode(name: string) {
  if (name === 'core') return `export * from ${JSON.stringify(coreURL)};`;
  const alias = aliases[name];
  if (!alias) return undefined;
  return [
    `import { ${alias.namespace} as namespace } from ${JSON.stringify(coreURL)};`,
    ...alias.names.map((name, index) => `const value${index} = namespace[${JSON.stringify(name)}]; export { value${index} as ${JSON.stringify(name)} };`),
    alias.defaultExport ? (alias.defaultProperty ? 'export default namespace.default;' : 'export default namespace;') : '',
  ].join('\n');
}

const filesystem = filesystemMode ? new FileSystemSourceProvider() : undefined;
const compiler = filesystem ? new ModuleCompiler(filesystem) : undefined;
const errors = new Map<string, string>();
const pending = new Map<string, Promise<void>>();
const wss = new WebSocketServer({ noServer: true });
const filesystemClients = new Set<WebSocket>();
const broadcast = (message: object) => {
  for (const client of filesystemClients) {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(message));
  }
};
function compile(page: string) {
  if (!isPageName(page)) return Promise.resolve();
  const task = (pending.get(page) ?? Promise.resolve()).then(async () => {
    try {
      if (!(await filesystemRegistry()).pages.some(entry => entry.name === page)) { errors.delete(page); return; }
      const recovered = errors.delete(page);
      const url = await compiler!.compile(page);
      if (url || recovered) broadcast({ page, url: url ?? compiler!.getEntry(page) });
    } catch (cause) {
      const error = String(cause);
      errors.set(page, error);
      broadcast({ page, error });
    }
  });
  pending.set(page, task);
  return task;
}

async function filesystemRegistry() {
  return { type: 'page-registry', pages: discoverPageRoutes(await filesystem!.listFiles('')) };
}
if (filesystemMode) await Promise.all((await filesystemRegistry()).pages.map(page => compile(page.name)));

const html = `<!doctype html><html lang="en" data-source-mode="${sourceMode}" data-core-version="${coreVersion}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Project Wisp</title><div id="root"></div><script type="module" src="${coreURL}"></script></html>`;
const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const send = (status: number, content: string, type = 'text/javascript', immutable = false) => {
    response.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-store' });
    response.end(content);
  };
  if (url.pathname === '/editor') {
    return send(200, '<!doctype html><html data-core-version="' + coreVersion + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Wisp Editor</title><link rel="stylesheet" href="/editor-assets/editor.css"></head><body><div id="editor-root"></div><script type="module" src="/editor-assets/editor.js"></script></body></html>', 'text/html');
  }
  if (url.pathname.startsWith('/editor-assets/')) {
    const asset = url.pathname.slice('/editor-assets/'.length);
    if (!/^[a-zA-Z0-9_./-]+$/.test(asset) || asset.split('/').includes('..')) return send(404, 'Not found');
    try {
      const contents = await readFile(path.join('dist/editor', asset));
      response.writeHead(200, { 'Content-Type': asset.endsWith('.json') ? 'application/json' : asset.endsWith('.css') ? 'text/css' : asset.endsWith('.woff2') ? 'font/woff2' : asset.endsWith('.ttf') ? 'font/ttf' : 'text/javascript', 'Cache-Control': 'no-store' });
      return response.end(contents);
    } catch { return send(404, 'Missing editor asset'); }
  }
  if (url.pathname === '/__pages') {
    const registry = filesystemMode ? await filesystemRegistry() : undefined;
    return send(registry ? 200 : 404, JSON.stringify(registry ?? {pages: [], needsSnapshot: true}), 'application/json');
  }
  if (url.pathname === '/__source-mode') return send(200, JSON.stringify({ mode: sourceMode, coreVersion }), 'application/json');
  if (filesystemMode && url.pathname === '/__filesystem-files') {
    try {
      const files = await filesystem!.listFiles('');
      const sources = Object.fromEntries(await Promise.all(files.filter(file => isHomeSource(file) && /\.(tsx?|jsx?|css)$/.test(file)).map(async file => [file, await filesystem!.readFile(file)])));
      return send(200, JSON.stringify(sources), 'application/json');
    } catch (error) { return send(400, JSON.stringify({error: String(error)}), 'application/json'); }
  }
  if (filesystemMode && url.pathname === '/__filesystem-edit' && request.method === 'POST') {
    if (request.headers.origin !== 'http://' + request.headers.host && request.headers.origin !== 'https://' + request.headers.host) return send(403, 'Invalid origin');
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const edit = JSON.parse(Buffer.concat(chunks).toString());
      assertHomeFile(edit.path, edit.type === 'rename' ? 'rename' : edit.type === 'delete' ? 'delete' : 'write');
      if (edit.to) assertHomeFile(edit.to, 'rename');
      if (edit.type === 'write' && typeof edit.content === 'string' && (typeof edit.expected === 'string' || edit.expected === null)) await filesystem!.write(edit.path, edit.content, edit.expected);
      else if (edit.type === 'delete' && typeof edit.expected === 'string') await filesystem!.remove(edit.path, edit.expected);
      else if (edit.type === 'rename' && typeof edit.expected === 'string') await filesystem!.rename(edit.path, edit.to, edit.expected);
      else throw new Error('Invalid edit');
      return send(200, JSON.stringify({ok:true}), 'application/json');
    } catch (error) { return send(409, JSON.stringify({error:String(error)}), 'application/json'); }
  }
  if (filesystemMode && url.pathname.startsWith('/__workspace-') || !filesystemMode && (url.pathname.startsWith('/__filesystem-') || url.pathname.startsWith('/__modules/') || url.pathname.startsWith('/__page/'))) return send(404, 'Source mode unavailable');
  if (url.pathname === '/__workspace-template') {
    const template = new FileSystemSourceProvider();
    const files = await template.listFiles('');
    const sources = Object.fromEntries(await Promise.all(files.filter(file => isHomeSource(file) && /\.(tsx?|jsx?|css)$/.test(file)).map(async file => [file, await template.readFile(file)])));
    return send(200, JSON.stringify(sources), 'application/json');
  }
  if (url.pathname === '/__compile-page' && !filesystemMode && request.method === 'POST') {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const input = JSON.parse(Buffer.concat(chunks).toString());
      if (input.coreVersion !== coreVersion) return send(409, JSON.stringify({error:'Core build changed; reload the application'}), 'application/json');
      const output = await compileBrowserPage(input.page, input.files, coreVersion);
      return send(200, JSON.stringify({...output, sourceRevision: input.sourceRevision, coreVersion}), 'application/json');
    } catch (error) {
      return send(422, JSON.stringify({error:String(error)}), 'application/json');
    }
  }
  if (url.pathname === '/wisp-module-worker.js' && !filesystemMode) {
    return send(200, await readFile('dist/module-worker.js', 'utf8'));
  }
  if (url.pathname.startsWith('/__workspace-') || url.pathname.startsWith('/__local-modules/') || url.pathname === '/__compile-page' || url.pathname === '/wisp-module-worker.js') return send(404, 'Source mode unavailable');
  if (url.pathname === '/core.js') {
    return send(url.pathname + url.search === coreURL ? 200 : 404, url.pathname + url.search === coreURL ? coreCode : 'Unknown core revision', 'text/javascript', true);
  }
  if (url.pathname.startsWith('/__shared/')) {
    if (url.searchParams.has('v') && url.searchParams.get('v') !== coreVersion) return send(404, 'Unknown core revision');
    const code = sharedCode(path.basename(url.pathname, '.js'));
    return send(code === undefined ? 404 : 200, code ?? 'Unknown shared module');
  }
  if (url.pathname.startsWith('/__modules/')) {
    const code = compiler!.getOutput(url.pathname + url.search);
    return send(code === undefined ? 404 : 200, code ?? 'Unknown module revision', 'text/javascript', true);
  }
  if (url.pathname.startsWith('/__page/')) {
    const page = url.pathname.slice('/__page/'.length);
    if (!(await filesystemRegistry()).pages.some(entry => entry.name === page)) return send(404, JSON.stringify({error:'Page not found'}), 'application/json');
    if (!compiler!.getEntry(page) && !errors.has(page)) await compile(page);
    const entry = compiler!.getEntry(page);
    return send(entry ? 200 : 404, JSON.stringify(entry ? { url: entry, error: errors.get(page) } : { error: errors.get(page) ?? 'Unknown page' }), 'application/json');
  }
  send(200, html, 'text/html');
});
server.on('upgrade', (request, socket, head) => {
  if (request.headers.origin && request.headers.origin !== 'http://' + request.headers.host && request.headers.origin !== 'https://' + request.headers.host) return socket.destroy();
  if (!filesystemMode || request.url !== '/__hmr') return socket.destroy();
  wss.handleUpgrade(request, socket, head, client => wss.emit('connection', client, request));
});
wss.on('connection', async socket => {
  filesystemClients.add(socket);
  socket.on('close', () => filesystemClients.delete(socket));
  const registry = await filesystemRegistry();
  if (socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(registry));
  for (const page of registry.pages) {
    const error = errors.get(page.name);
    const url = compiler!.getEntry(page.name);
    if (error || url) socket.send(JSON.stringify({ page: page.name, error, url }));
  }
});

const timers = new Map<string, ReturnType<typeof setTimeout>>();
filesystem?.watch(changes => {
  broadcast({ type: 'source-changes', changes: changes.filter(change => isHomeSource(change.path)) });
  void filesystemRegistry().then(broadcast).catch(console.error);
  for (const change of changes) {
    const page = change.path.split('/')[0];
    if (!isPageName(page)) continue;
    clearTimeout(timers.get(page));
    timers.set(page, setTimeout(() => { timers.delete(page); void compile(page); }, 50));
  }
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, '127.0.0.1', () => console.log(`Wisp running at http://127.0.0.1:${port}`));
