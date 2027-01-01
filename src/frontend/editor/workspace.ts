import { contextHeaders, eventsForWorkspace } from '../context';
import { type PageRoute } from '../../shared/pages/registry';
import { isWorkspaceSource } from '../../shared/pages/page';
import {
  applySourceOperations, workingSources, normalizeEditorPath, EditorOperationError,
  type FileOperation, type SourceSnapshot,
} from '../../shared/source-operations';

export function readWorkspaceFile(files: SourceSnapshot, file: string) {
  normalizeEditorPath(file);
  if (!Object.hasOwn(files, file)) throw new EditorOperationError('NOT_FOUND', 'File not found: ' + file, file);
  return files[file];
}

export interface IEditorWorkspace {
  initialize(): Promise<void>;
  snapshot(): Promise<SourceSnapshot>;
  applyChanges(changes: FileOperation[]): Promise<{changedPaths: string[]; sourceRevision: string}>;
  listFiles(): string[];
  readFile(file: string): string;
  writeFile(file: string, content: string): Promise<void>;
  createFile(file: string, content: string): Promise<void>;
  removeFile(file: string): Promise<void>;
  renameFile(from: string, to: string): Promise<void>;
}

abstract class BaseServerWorkspace implements IEditorWorkspace {
  protected abstract readonly prefix: string;
  private revision?: string;
  private files: SourceSnapshot = {};
  private queue = Promise.resolve();
  private blocked = new Set<string>();
  constructor(
    protected readonly onStatus: (message: string) => void,
    private readonly onChange: (previous: SourceSnapshot, current: SourceSnapshot) => void,
    protected readonly onRegistry: (pages: PageRoute[]) => void = () => {},
  ) {}
  async initialize() {
    await this.refresh();
    this.connect();
  }
  listFiles() { return Object.keys(this.files).filter(isWorkspaceSource).sort(); }
  readFile(file: string) { return readWorkspaceFile(this.files, file); }
  async snapshot() {
    await this.queue;
    const response = await fetch(this.prefix + '-files',{headers:contextHeaders});
    if (!response.ok) throw new Error('Could not read workspace');
    return workingSources(await response.json());
  }
  writeFile(file: string, content: string) {
    return this.applyChanges([{type:'writeFile', path:file, content}]).then(() => {});
  }
  createFile(file: string, content: string) {
    return this.applyChanges([{type:'createFile', path:file, content}]).then(() => {});
  }
  resolveConflict(file: string, content?: string) {
    this.blocked.delete(file);
    return content === undefined ? Promise.resolve() : this.writeFile(file, content);
  }
  removeFile(file: string) { return this.applyChanges([{type:'deleteFile', path:file}]).then(() => {}); }
  renameFile(from: string, to: string) { return this.applyChanges([{type:'renameFile', from, to}]).then(() => {}); }

  protected enqueue<T>(action: () => Promise<T>) {
    const task = this.queue.then(action);
    this.queue = task.then(() => {}, () => {});
    return task;
  }
  applyChanges(changes: FileOperation[]) {
    return this.enqueue(async () => {
      const expected = workingSources(this.files);
      const proposed = applySourceOperations(expected, changes);
      for (const file of proposed.changedPaths) if (this.blocked.has(file)) throw new Error('Resolve workspace conflict before saving: ' + file);
      const response = await fetch(this.prefix + '-batch', {
        method:'POST', headers:{...contextHeaders,'Content-Type':'application/json'}, body:JSON.stringify({changes, expected, revision:this.revision}),
      });
      const result = await response.json();
      if (!response.ok) {
        if (result.code === 'CONFLICT') {
          for (const file of proposed.changedPaths) this.blocked.add(file);
          await this.refresh();
        }
        throw new EditorOperationError(result.code ?? 'IO_ERROR', result.error,
          result.path ?? proposed.changedPaths[0]);
      }
      const previous = this.files;
      this.files = result.files;
      this.revision = result.sourceRevision;
      this.onChange(previous, this.files);
      this.onStatus('Saved');
      return {changedPaths:result.changedPaths as string[], sourceRevision:result.sourceRevision as string};
    });
  }
  protected async refresh() {
    const response = await fetch(this.prefix + '-files',{headers:contextHeaders});
    if (!response.ok) throw new Error('Could not read workspace');
    const current: SourceSnapshot = await response.json();
    this.revision = response.headers.get('X-Revision') ?? undefined;
    const previous = this.files;
    this.files = current;
    this.onChange(previous, current);
  }
  protected abstract connect(): void;
}

export class RemoteWorkspace extends BaseServerWorkspace {
  protected readonly prefix = '/__remote';
  protected connect() {
    const events = eventsForWorkspace();
    events.onmessage = event => {
      if (JSON.parse(event.data).type === 'source-changes') {
        void this.enqueue(() => this.refresh()).catch(error => this.onStatus(String(error)));
      }
    };
    events.onopen = () => void this.enqueue(() => this.refresh()).catch(error => this.onStatus(String(error)));
    window.addEventListener('pagehide', () => events.close(), {once:true});
  }
}

export class FilesystemWorkspace extends BaseServerWorkspace {
  protected readonly prefix = '/__filesystem';
  protected connect() {
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/__hmr`);
    socket.onopen = () => { this.onStatus('Filesystem connected'); void this.enqueue(() => this.refresh()).catch(error => this.onStatus(String(error))); };
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.type === 'page-registry') this.onRegistry(message.pages);
      if (message.type === 'source-changes') void this.enqueue(() => this.refresh()).catch(error => this.onStatus(String(error)));
    };
    socket.onclose = () => {
      this.onStatus('Filesystem disconnected');
      setTimeout(() => this.connect(), 750);
    };
  }
}
