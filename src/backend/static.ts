import { createServer, request } from 'node:http';
import { readFile } from 'node:fs/promises';
import { routes, output, coreVersion, sourceMode } from './site';

const types: Record<string, string> = {
  html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json',
  txt: 'text/markdown', ttf: 'font/ttf', woff2: 'font/woff2', svg: 'image/svg+xml',
};

export async function serveStatic(port: number, backendPort: number) {
  const root = output + '/static';
  const config = JSON.parse(await readFile(root + '/__source-mode', 'utf8'));
  if (config.mode !== sourceMode || config.coreVersion !== coreVersion) {
    throw new Error('Run npm run build:static with the current source mode and core build.');
  }
  const backend = { hostname: '127.0.0.1', port: backendPort };
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    res.setHeader('Link', '</llms.txt>; rel="describedby"; type="text/markdown"');
    if (pathname === '/login') {
      res.writeHead(404).end('Page not found');
      return;
    }
    const json = pathname === '/__source-mode' || (sourceMode === 'indexeddb' && pathname === '/__workspace-template');
    if (pathname.startsWith('/__') && !json && !pathname.startsWith('/__shared/')) {
      const upstream = request({ ...backend, path: req.url, method: req.method, headers: req.headers }, reply => {
        res.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(res);
      });
      upstream.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
      return;
    }
    if (!['GET', 'HEAD'].includes(req.method ?? '') || !/^\/[\w./-]*$/.test(pathname) || pathname.split('/').includes('..')) {
      res.writeHead(404).end();
      return;
    }
    const asset = json || pathname.startsWith('/editor-assets/') || pathname.startsWith('/__shared/') || /\.[^/]+$/.test(pathname);
    const file = pathname === routes.editor || pathname === routes.chat ? pathname + '.html' : asset ? pathname : '/index.html';
    try {
      const data = await readFile(root + file);
      res.writeHead(200, {
        'Content-Type': json ? 'application/json' : types[file.split('.').pop()!] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/__hmr' || sourceMode !== 'filesystem') return socket.destroy();
    const upstream = request({ ...backend, path: req.url, headers: req.headers });
    upstream.on('upgrade', (reply, remote, pending) => {
      socket.write(['HTTP/1.1 101 Switching Protocols', ...reply.rawHeaders.reduce<string[]>((lines, value, i) => {
        if (i % 2 === 0) lines.push(value + ': ' + reply.rawHeaders[i + 1]);
        return lines;
      }, []), '', ''].join('\r\n'));
      remote.write(head);
      socket.write(pending);
      remote.on('error', () => socket.destroy());
      socket.on('error', () => remote.destroy());
      remote.pipe(socket).pipe(remote);
    });
    upstream.on('error', () => socket.destroy());
    upstream.end();
  });
  server.listen(port, '127.0.0.1', () => console.log('Wisp static site at http://127.0.0.1:' + (server.address() as import('node:net').AddressInfo).port));
}
