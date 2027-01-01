import { development } from './auth/setup';
import { discoverPageRoutes, isPageName } from '../shared/pages/registry';
import { assertHomeFile, isWorkspaceSource } from '../shared/pages/page';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { FileSystemSourceProvider } from './storage/file';
import { handleApi, isApiRoute } from './api/routes';
import { WebSocketServer, WebSocket } from 'ws';
import { ModuleCompiler } from './compiler/compiler';
import { compiledStatus, compilationError, type CompilationStatus } from '../shared/diagnostics';
import { EditorOperationError, type SourceSnapshot, type SourceChange } from '../shared/source-operations';
import { Readable } from 'node:stream';
import { agentResponse, isAgentRoute } from './api/agent';
import { providerFetch } from './agent/node-fetch';
import { routes, output, chatHTML, sourceMode, filesystemMode, coreVersion, coreCode, coreURL, sharedCode, html, editorHTML, workspaceTemplate } from './site';

const dev = process.argv.includes('--sandbox') ? undefined : development(process.env);
const filesystem = filesystemMode ? new FileSystemSourceProvider() : undefined;
const compiler = filesystem ? new ModuleCompiler(filesystem) : undefined;
const errors = new Map<string, string>();
const pending = new Map<string, Promise<void>>();
let filesystemStatus: CompilationStatus = {status:'idle', diagnostics:[]};
let filesystemMutation = Promise.resolve();
let editingFilesystem = false;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function filesystemRevision(files: SourceSnapshot) {
  return createHash('sha256').update(JSON.stringify(files)).digest('hex');
}

function scheduleFilesystemCompile() {
  clearTimeout(timers.get('home'));
  filesystemStatus = {status:'pending', diagnostics:[]};
  timers.set('home', setTimeout(() => {
    timers.delete('home');
    if (!editingFilesystem) void compile('home');
  }, 180));
}

function withFilesystemMutation<T>(action: () => Promise<T>) {
  const task = filesystemMutation.then(async () => {
    editingFilesystem = true;
    clearTimeout(timers.get('home'));
    await pending.get('home');
    try { return await action(); }
    finally { editingFilesystem = false; scheduleFilesystemCompile(); }
  });
  filesystemMutation = task.then(() => {}, () => {});
  return task;
}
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
    let sourceRevision: string | undefined;
    try {
      sourceRevision = filesystemRevision(await filesystem!.readHomeSources());
      filesystemStatus = {status:'compiling', sourceRevision, diagnostics:[]};
      if (!(await filesystemRegistry()).pages.some(entry => entry.name === page)) { errors.delete(page); return; }
      const recovered = errors.delete(page);
      const url = await compiler!.compile(page);
      filesystemStatus = compiledStatus(sourceRevision, compiler!.themeErrors);
      if (url || recovered) broadcast({ page, url: url ?? compiler!.getEntry(page) });
    } catch (cause) {
      const error = String(cause);
      errors.set(page, error);
      filesystemStatus = {status:'failed', sourceRevision, diagnostics:[compilationError(cause)]};
      broadcast({ page, error });
    }
  });
  pending.set(page, task);
  void task.finally(() => { if (pending.get(page) === task) pending.delete(page); });
  return task;
}

async function filesystemRegistry() {
  return { type: 'page-registry', pages: discoverPageRoutes(await filesystem!.listFiles('')) };
}
if (filesystemMode) await Promise.all((await filesystemRegistry()).pages.map(page => compile(page.name)));

const agentSecret = process.env.WISP_AGENT_SECRET || crypto.randomUUID();
const privateApp = sourceMode === 'database' ? await (await import('./backoffice/hosted')).hosted(agentSecret, dev) : undefined;
const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const send = (status: number, content: string, type = 'text/javascript', immutable = false) => {
    response.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-store' });
    response.end(content);
  };
  if (url.pathname === '/favicon.svg') return send(200, await readFile('favicon.svg', 'utf8'), 'image/svg+xml');
  if (url.pathname === '/llms.txt') {
    try {
      return send(200, await readFile('llms.txt', 'utf8'), 'text/markdown');
    } catch {
      return send(404, 'Agent documentation unavailable', 'text/plain');
    }
  }
  response.setHeader('Link', '</llms.txt>; rel="describedby"; type="text/markdown"');
  let requestSecret = agentSecret;
  let stateSecret:string|undefined;
  if (privateApp && url.pathname !== '/core.js' && !url.pathname.startsWith('/editor-assets/') && !url.pathname.startsWith('/__shared/')) {
    try {
      const key = await privateApp(request,response,url.pathname);
      if (!key) return;
      requestSecret = key.credential;
      stateSecret = key.state;
    } catch {
      if (!response.headersSent) send(400,JSON.stringify({error:'Request rejected'}),'application/json');
      else response.end();
      return;
    }
  }
  if (url.pathname === routes.chat) return send(200, chatHTML, 'text/html');
  if (isAgentRoute(url.pathname)) {
    const controller = new AbortController();
    response.on('close', () => controller.abort());
    try {
      const init = {
        method: request.method, headers: new Headers(request.headers as Record<string,string>),
        signal: controller.signal, duplex: 'half',
        body: request.method === 'POST' ? Readable.toWeb(request) as ReadableStream : undefined,
      };
      const origin = process.env.WISP_PUBLIC_ORIGIN || 'http://' + request.headers.host;
      const result = await agentResponse(new Request(new URL(url.pathname, origin), init), providerFetch, requestSecret,stateSecret);
      response.writeHead(result.status, Object.fromEntries(result.headers));
      response.end(await result.text());
    } catch {
      if (!response.headersSent) response.writeHead(400);
      response.end();
    }
    return;
  }
  if (url.pathname === routes.editor) {
    return send(200, editorHTML, 'text/html');
  }
  if (url.pathname.startsWith('/editor-assets/')) {
    const asset = url.pathname.slice('/editor-assets/'.length);
    if (!/^[a-zA-Z0-9_./-]+$/.test(asset) || asset.split('/').includes('..')) return send(404, 'Not found');
    try {
      const contents = await readFile(path.join(output, 'editor', asset));
      response.writeHead(200, { 'Content-Type': asset.endsWith('.json') ? 'application/json' : asset.endsWith('.css') ? 'text/css' : asset.endsWith('.woff2') ? 'font/woff2' : asset.endsWith('.ttf') ? 'font/ttf' : 'text/javascript', 'Cache-Control': 'no-store' });
      return response.end(contents);
    } catch { return send(404, 'Missing editor asset'); }
  }
  if (url.pathname === '/__pages') {
    const registry = filesystemMode ? await filesystemRegistry() : undefined;
    return send(registry ? 200 : 404, JSON.stringify(registry ?? {pages: [], needsSnapshot: true}), 'application/json');
  }
  if (isApiRoute(url.pathname)) {
    const result = await handleApi(request.method, async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      return JSON.parse(Buffer.concat(chunks).toString());
    }, { mode: sourceMode, coreVersion });
    response.writeHead(result.status, Object.fromEntries(result.headers));
    return response.end(await result.text());
  }
  if (url.pathname === '/__source-mode') return send(200, JSON.stringify({ mode: sourceMode, coreVersion }), 'application/json');
  if (filesystemMode && url.pathname === '/__filesystem-files') {
    try {
      await filesystemMutation;
      return send(200, JSON.stringify(await filesystem!.readHomeSources()), 'application/json');
    } catch (error) { return send(400, JSON.stringify({error: String(error)}), 'application/json'); }
  }
  if (filesystemMode && url.pathname === '/__filesystem-diagnostics') {
    await filesystemMutation;
    const sourceRevision = filesystemRevision(await filesystem!.readHomeSources());
    const status = filesystemStatus.sourceRevision === sourceRevision ? filesystemStatus : {status:'pending', sourceRevision, diagnostics:[]};
    return send(200, JSON.stringify(status), 'application/json');
  }
  if (filesystemMode && url.pathname === '/__filesystem-batch' && request.method === 'POST') {
    if (request.headers.origin !== 'http://' + request.headers.host && request.headers.origin !== 'https://' + request.headers.host) return send(403, 'Invalid origin');
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const input = JSON.parse(Buffer.concat(chunks).toString());
      const result = await withFilesystemMutation(() => filesystem!.applyBatch(input.changes, input.expected));
      if (result.changedPaths.length) {
        const changes: SourceChange[] = result.changedPaths.map(path => ({
          path,
          type: !Object.hasOwn(result.files, path) ? 'delete' : Object.hasOwn(input.expected, path) ? 'update' : 'create',
        }));
        broadcast({ type: 'source-changes', changes });
      }
      return send(200, JSON.stringify({...result, sourceRevision:filesystemRevision(result.files)}), 'application/json');
    } catch (error) {
      return send(409, JSON.stringify(error instanceof EditorOperationError
        ? { error: error.message, code: error.code, path: error.path }
        : { error: String(error), code: 'IO_ERROR' }), 'application/json');
    }
  }
  if (filesystemMode && url.pathname === '/__filesystem-edit' && request.method === 'POST') {
    if (request.headers.origin !== 'http://' + request.headers.host && request.headers.origin !== 'https://' + request.headers.host) return send(403, 'Invalid origin');
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const edit = JSON.parse(Buffer.concat(chunks).toString());
      await withFilesystemMutation(async () => {
      assertHomeFile(edit.path, edit.type === 'rename' ? 'rename' : edit.type === 'delete' ? 'delete' : 'write');
      if (edit.to) assertHomeFile(edit.to, 'rename');
      if (edit.type === 'write' && typeof edit.content === 'string' && (typeof edit.expected === 'string' || edit.expected === null)) await filesystem!.write(edit.path, edit.content, edit.expected);
      else if (edit.type === 'delete' && typeof edit.expected === 'string') await filesystem!.remove(edit.path, edit.expected);
      else if (edit.type === 'rename' && typeof edit.expected === 'string') await filesystem!.rename(edit.path, edit.to, edit.expected);
      else throw new Error('Invalid edit');
      });
      return send(200, JSON.stringify({ok:true}), 'application/json');
    } catch (error) { return send(409, JSON.stringify({error:String(error)}), 'application/json'); }
  }
  if (filesystemMode && url.pathname.startsWith('/__workspace-') || !filesystemMode && (url.pathname.startsWith('/__filesystem-') || url.pathname.startsWith('/__modules/') || url.pathname.startsWith('/__page/'))) return send(404, 'Source mode unavailable');
  if (url.pathname === '/__workspace-template') {
    const sources = await workspaceTemplate();
    return send(200, JSON.stringify(sources), 'application/json');
  }
  if (url.pathname === '/wisp-module-worker.js' && !filesystemMode) {
    return send(200, await readFile(output + '/module-worker.js', 'utf8'));
  }
  if (url.pathname.startsWith('/__workspace-') || url.pathname.startsWith('/__local-modules/') || url.pathname === '/wisp-module-worker.js') return send(404, 'Source mode unavailable');
  if (url.pathname === '/core.js' || url.pathname.startsWith('/__shared/'))
    response.setHeader('Access-Control-Allow-Origin','*');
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
  if (process.argv.includes('--static') && url.pathname.startsWith('/__')) return send(404, 'Unknown service', 'text/plain');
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

filesystem?.watch(changes => {
  if (editingFilesystem) return;
  const relevant = changes.filter(change => isWorkspaceSource(change.path));
  if (!relevant.length) return;
  broadcast({type:'source-changes', changes:relevant});
  void filesystemRegistry().then(broadcast).catch(console.error);
  scheduleFilesystemCompile();
});

const port = Number(process.env.PORT ?? 3000);
if (process.argv.includes('--static')) {
  const { serveStatic } = await import('./static');
  server.listen(0, '127.0.0.1', async () => {
    const address = server.address();
    if (address && typeof address !== 'string') await serveStatic(port, address.port);
  });
} else {
  server.listen(port, '127.0.0.1', () => console.log("Wisp running at http://127.0.0.1:" + (server.address() as import("node:net").AddressInfo).port));
}
