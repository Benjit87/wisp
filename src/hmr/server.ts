import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import chokidar from 'chokidar';
import { WebSocketServer, WebSocket } from 'ws';
import { ModuleCompiler } from './compiler';
import { aliases } from './shared';

const core = await build({
  entryPoints: ['src/core/index.tsx'], bundle: true, splitting: false,
  format: 'esm', platform: 'browser', write: false, sourcemap: 'inline',
  define: { 'process.env.NODE_ENV': '"development"' },
});
const coreCode = core.outputFiles[0].text;
const coreURL = '/core.js?v=' + createHash('sha256').update(coreCode).digest('hex').slice(0, 16);


function sharedCode(name: string) {
  if (name === 'core') return `export * from ${JSON.stringify(coreURL)};`;
  const alias = aliases[name];
  if (!alias) return undefined;
  return [
    `import { ${alias.namespace} as namespace } from ${JSON.stringify(coreURL)};`,
    ...alias.names.map(name => `export const ${name} = namespace.${name};`),
    alias.defaultExport ? 'export default namespace;' : '',
  ].join('\n');
}

const compiler = new ModuleCompiler();
const errors = new Map<string, string>();
const pending = new Map<string, Promise<void>>();
const wss = new WebSocketServer({ noServer: true });
const broadcast = (message: object) => {
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(message));
  }
};
function compile(page: string) {
  const task = (pending.get(page) ?? Promise.resolve()).then(async () => {
    try {
      const recovered = errors.delete(page);
      const url = await compiler.compile(page);
      if (url || recovered) broadcast({ page, url: url ?? compiler.getEntry(page) });
    } catch (cause) {
      const error = String(cause);
      errors.set(page, error);
      broadcast({ page, error });
    }
  });
  pending.set(page, task);
  return task;
}

const pages = await readdir('src/pages', { withFileTypes: true });
await Promise.all(pages.filter(item => item.isDirectory()).map(item => compile(item.name)));

const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Wisp</title><div id="root"></div><script type="module" src="${coreURL}"></script></html>`;
const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const send = (status: number, content: string, type = 'text/javascript', immutable = false) => {
    response.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-store' });
    response.end(content);
  };
  if (url.pathname === '/core.js') {
    return send(url.pathname + url.search === coreURL ? 200 : 404, url.pathname + url.search === coreURL ? coreCode : 'Unknown core revision', 'text/javascript', true);
  }
  if (url.pathname.startsWith('/__shared/')) {
    const code = sharedCode(path.basename(url.pathname, '.js'));
    return send(code === undefined ? 404 : 200, code ?? 'Unknown shared module');
  }
  if (url.pathname.startsWith('/__modules/')) {
    const code = compiler.getOutput(url.pathname + url.search);
    return send(code === undefined ? 404 : 200, code ?? 'Unknown module revision', 'text/javascript', true);
  }
  if (url.pathname.startsWith('/__page/')) {
    const page = url.pathname.slice('/__page/'.length);
    if (!compiler.getEntry(page) && !errors.has(page)) await compile(page);
    const entry = compiler.getEntry(page);
    return send(entry ? 200 : 404, JSON.stringify(entry ? { url: entry, error: errors.get(page) } : { error: errors.get(page) ?? 'Unknown page' }), 'application/json');
  }
  send(200, html, 'text/html');
});
server.on('upgrade', (request, socket, head) => {
  if (request.url !== '/__hmr') return socket.destroy();
  wss.handleUpgrade(request, socket, head, client => wss.emit('connection', client, request));
});
wss.on('connection', socket => {
  for (const page of pages.filter(item => item.isDirectory())) {
    const error = errors.get(page.name);
    const url = compiler.getEntry(page.name);
    if (error || url) socket.send(JSON.stringify({ page: page.name, error, url }));
  }
});

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const watcher = chokidar.watch('src/pages', { ignoreInitial: true, awaitWriteFinish: { stabilityThreshold: 75, pollInterval: 25 } });
watcher.on('all', (_, filename) => {
  const page = path.relative('src/pages', filename).split(path.sep)[0];
  if (!page || page === '..') return;
  clearTimeout(timers.get(page));
  timers.set(page, setTimeout(() => { timers.delete(page); void compile(page); }, 50));
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, '127.0.0.1', () => console.log(`Wisp running at http://127.0.0.1:${port}`));
