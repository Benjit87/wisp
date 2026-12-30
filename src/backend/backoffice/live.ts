import type { ServerResponse } from 'node:http';
import { ModuleCompiler } from '../compiler/compiler';
import { DatabaseSourceProvider } from '../storage/database';
import type { DB } from '../database/store';
import { compiledStatus, compilationError, type CompilationStatus } from '../../shared/diagnostics';
import { discoverPageRoutes } from '../../shared/pages/registry';
import { session } from '../auth/session';
import { membership } from '../permissions/access';

type Listener = { id: string; response: ServerResponse };
const send = (response: ServerResponse, data: object) => response.write('data: ' + JSON.stringify(data) + '\n\n');

export class LiveWorkspace {
  private listeners = new Set<Listener>();
  private compiler?: ModuleCompiler;
  private generation = 0;
  private themeFallback = false;
  private timer?: ReturnType<typeof setTimeout>;
  private task?: Promise<void>;
  status: CompilationStatus = { status: 'idle', diagnostics: [] };

  constructor(
    private db: DB,
    readonly workspace: string,
    private version: string
  ) {}
  private authorized(id: string) {
    const current = session(this.db, id);
    return current?.workspace === this.workspace && membership(this.db, current.user, this.workspace);
  }
  validate() {
    for (const listener of this.listeners) {
      if (!this.authorized(listener.id)) {
        listener.response.end('event: expired\ndata: {}\n\n');
        this.listeners.delete(listener);
      }
    }
  }
  private publish(data: object) {
    this.validate();
    for (const { response } of this.listeners) send(response, data);
  }
  subscribe(id: string, response: ServerResponse, files: Record<string, string>) {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    const listener = { id, response };
    this.listeners.add(listener);
    const heartbeat = setInterval(() => {
      this.validate();
      if (!response.writableEnded) response.write(': ping\n\n');
    }, 15000);
    response.on('close', () => {
      clearInterval(heartbeat);
      this.listeners.delete(listener);
    });
    send(response, { type: 'page-registry', pages: discoverPageRoutes(Object.keys(files)) });
    if (this.compiler) send(response, this.entry());
  }
  changed(revision: string) {
    this.generation++;
    this.status = { status: 'pending', sourceRevision: revision, diagnostics: [] };
    this.publish({ type: 'source-changes' });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.ensure();
    }, 200);
  }
  entry() {
    return {
      page: 'home',
      url: this.compiler?.getEntry('home'),
      error: this.status.status === 'failed' && !this.themeFallback ? this.status.diagnostics[0]?.message : undefined,
    };
  }
  module(url: string) {
    return this.compiler?.getOutput(url);
  }
  async ensure() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.status.status !== 'idle' && this.status.status !== 'pending') return this.task;
    const generation = this.generation;
    const source = new DatabaseSourceProvider(this.db, this.workspace);
    const sourceRevision = source.revision;
    this.status = { status: 'compiling', sourceRevision, diagnostics: [] };
    const compiler = new ModuleCompiler(
      source,
      '/__modules/' + this.workspace + '/',
      this.workspace + '/',
      this.version
    );
    this.task = compiler
      .compile('home')
      .then(() => {
        if (generation !== this.generation) return;
        this.compiler = compiler;
        this.themeFallback = compiler.themeErrors.length > 0;
        this.status = compiledStatus(sourceRevision, compiler.themeErrors);
      })
      .catch((error) => {
        if (generation !== this.generation) return;
        this.themeFallback = false;
        this.status = { status: 'failed', sourceRevision, diagnostics: [compilationError(error)] };
      })
      .then(() => {
        if (generation === this.generation) this.publish(this.entry());
      });
    return this.task;
  }
}
