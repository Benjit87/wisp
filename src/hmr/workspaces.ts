import { discoverPageRoutes } from '../core/routes';
import { isCorePageSource } from '../core/page-source';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { WebSocket } from 'ws';
import { ModuleCompiler } from './compiler';
import { BrowserSourceProvider, type SourceChange } from './source-provider';

export class BrowserWorkspace {
  readonly id = randomUUID();
  readonly provider = new BrowserSourceProvider();
  readonly compiler = new ModuleCompiler(this.provider, '/__workspace-modules/' + this.id + '/', this.id + '/');
  readonly updates = new Map<string, { page: string; url?: string; error?: string }>();
  readonly clients = new Set<WebSocket>();
  private queue = Promise.resolve();
  private affected = new Set<string>();
  private synchronized = false;

  constructor() {
    this.provider.watch(changes => {
      for (const change of changes) this.affected.add(change.path.split('/')[0]);
    });
  }
  async registry() {
    return { type: 'page-registry', pages: discoverPageRoutes(await this.provider.listFiles('')), needsSnapshot: !this.synchronized };
  }
  connect(socket: WebSocket) {
    this.clients.add(socket);
    void this.registry().then(message => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); });
    for (const update of this.updates.values()) socket.send(JSON.stringify(update));
    socket.on('close', () => this.clients.delete(socket));
  }
  sync(socket: WebSocket, message: { type: string; revision: number; files?: Record<string, string>; changes?: SourceChange[] }) {
    this.queue = this.queue.then(async () => {
      try {
        if (message.type === 'bootstrap' && this.synchronized) return;
        if ((message.type === 'snapshot' || message.type === 'bootstrap') && message.files) this.provider.snapshot(Object.fromEntries(Object.entries(message.files).filter(([file]) => !isCorePageSource(file))), message.revision);
        else if (message.type === 'delta' && Array.isArray(message.changes)) this.provider.apply(message.changes.filter(change => !isCorePageSource(change.path)), message.revision);
        else throw new Error('Invalid source message');
        this.synchronized = true;
        const registry = await this.registry();
        this.broadcast(registry);
        const affected = [...this.affected];
        this.affected.clear();
        for (const page of affected) {
          if (!/^[a-zA-Z0-9_-]+$/.test(page)) continue;
          if (!registry.pages.some(entry => entry.name === page)) {
            this.updates.delete(page);
            continue;
          }
          let update;
          try {
            await this.compiler.compile(page);
            update = { page, url: this.compiler.getEntry(page) };
          } catch (cause) {
            update = { page, error: String(cause), url: this.compiler.getEntry(page) };
          }
          this.updates.set(page, update);
          this.broadcast(update);
        }
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ack', revision: message.revision }));
      } catch (cause) {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'resync', error: String(cause) }));
      }
    });
  }
  private broadcast(update: object) {
    for (const client of this.clients) if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(update));
  }
}

export const workspaces = new Map<string, BrowserWorkspace>();
export function workspaceFor(request: IncomingMessage) {
  const id = request.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith('wisp-workspace='))?.slice('wisp-workspace='.length);
  return id ? workspaces.get(id) : undefined;
}
