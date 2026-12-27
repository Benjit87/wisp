import { type PageRoute } from '../../shared/routes';
import { isHomeSource } from '../../shared/page-source';
import {
  loadHomeTemplate, openDatabase, readSources, updateSources, replaceHome,
  publishLocal, subscribeLocal, sourcePages, revisionOf, type SourceUpdate,
} from '../runtime/local-storage';
import { compileLocalPage } from '../runtime/local-compiler';
import {
  applySourceOperations, workingSources, normalizeEditorPath, EditorOperationError,
  type FileOperation, type SourceSnapshot,
} from '../../shared/source-operations';

function readWorkspaceFile(files: SourceSnapshot, file: string) {
  normalizeEditorPath(file);
  if (!Object.hasOwn(files, file)) throw new EditorOperationError('NOT_FOUND', 'File not found: ' + file, file);
  return files[file];
}

export class BrowserWorkspace implements EditorWorkspace {
  private files: SourceSnapshot = {};
  private database!: IDBDatabase;
  private writes = Promise.resolve();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  constructor(
    private readonly onStatus: (message: string) => void,
    private readonly onRegistry: (pages: PageRoute[]) => void = () => {},
    private readonly onChange: (previous: SourceSnapshot, current: SourceSnapshot) => void = () => {},
  ) {}

  async initialize() {
    this.database = await openDatabase();
    this.files = await readSources(this.database);
    this.onRegistry(sourcePages(this.files));
    subscribeLocal(event => {
      if (event.type !== 'sources') return;
      const refresh = this.writes.then(async () => {
        const previous = this.files;
        this.files = await readSources(this.database);
        this.onRegistry(sourcePages(this.files));
        this.onChange(workingSources(previous), workingSources(this.files));
      });
      this.writes = refresh.catch(error => this.onStatus(String(error)));
    });
    window.addEventListener('online', () => this.scheduleAll());
    this.scheduleAll();
    this.onStatus('Local workspace ready');
  }

  listFiles() { return Object.keys(this.files).filter(isHomeSource).sort(); }
  readFile(file: string) { return readWorkspaceFile(this.files, file); }
  async snapshot() {
    await this.writes;
    return workingSources(await readSources(this.database));
  }
  writeFile(file: string, content: string) {
    return this.applyChanges([{type:'writeFile', path:file, content}]).then(() => {});
  }
  createFile(file: string, content: string) {
    return this.applyChanges([{type:'createFile', path:file, content}]).then(() => {});
  }
  removeFile(file: string) { return this.applyChanges([{type:'deleteFile', path:file}]).then(() => {}); }
  renameFile(from: string, to: string) { return this.applyChanges([{type:'renameFile', from, to}]).then(() => {}); }

  applyChanges(changes: FileOperation[]) {
    return this.commitSources(latest => applySourceOperations(latest, changes));
  }

  async resetHome() {
    const template = await loadHomeTemplate();
    await this.commitSources(replaceHome(template), true);
  }

  private commitSources(update: SourceUpdate, reset = false) {
    const operation = this.writes.then(async () => {
      const result = await updateSources(this.database, update);
      const previous = this.files;
      this.files = result.files;
      const sourceRevision = await revisionOf(workingSources(result.files));
      if (reset || result.changedPaths.length) {
        this.onRegistry(sourcePages(result.files));
        if (!reset) this.onChange(workingSources(previous), workingSources(result.files));
        publishLocal({type:'sources', pages:['home']});
        this.schedule('home');
        this.onStatus(reset ? 'Home reset locally' : 'Saved locally');
      }
      return {changedPaths:result.changedPaths, sourceRevision};
    });
    this.writes = operation.then(() => {}, () => {});
    return operation;
  }

  private scheduleAll() {
    for (const page of sourcePages(this.files)) this.schedule(page.name);
  }
  private schedule(page: string) {
    clearTimeout(this.timers.get(page));
    if (!Object.hasOwn(this.files, page + '/index.tsx')) return;
    this.timers.set(page, setTimeout(async () => {
      this.timers.delete(page);
      this.onStatus('Compiling…');
      try {
        const result = await compileLocalPage(page);
        this.onStatus(result.error ?? 'Saved locally');
      } catch (error) { this.onStatus(String(error)); }
    }, 300));
  }
}

export interface EditorWorkspace {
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

export class FilesystemWorkspace implements EditorWorkspace {
  private files: SourceSnapshot = {};
  private queue = Promise.resolve();
  private blocked = new Set<string>();
  constructor(
    private readonly onStatus: (message: string) => void,
    private readonly onChange: (previous: SourceSnapshot, current: SourceSnapshot) => void,
    private readonly onRegistry: (pages: PageRoute[]) => void = () => {},
  ) {}
  async initialize() {
    await this.refresh();
    this.connect();
  }
  listFiles() { return Object.keys(this.files).filter(isHomeSource).sort(); }
  readFile(file: string) { return readWorkspaceFile(this.files, file); }
  async snapshot() {
    await this.queue;
    const response = await fetch('/__filesystem-files');
    if (!response.ok) throw new Error('Could not read filesystem workspace');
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

  private enqueue<T>(action: () => Promise<T>) {
    const task = this.queue.then(action);
    this.queue = task.then(() => {}, () => {});
    return task;
  }
  applyChanges(changes: FileOperation[]) {
    return this.enqueue(async () => {
      const expected = workingSources(this.files);
      const proposed = applySourceOperations(expected, changes);
      for (const file of proposed.changedPaths) if (this.blocked.has(file)) throw new Error('Resolve disk conflict before saving: ' + file);
      const response = await fetch('/__filesystem-batch', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({changes, expected}),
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
      this.onChange(previous, this.files);
      this.onStatus('Saved to disk');
      return {changedPaths:result.changedPaths as string[], sourceRevision:result.sourceRevision as string};
    });
  }
  private async refresh() {
    const response = await fetch('/__filesystem-files');
    if (!response.ok) throw new Error('Could not read filesystem workspace');
    const current: SourceSnapshot = await response.json();
    const previous = this.files;
    this.files = current;
    this.onChange(previous, current);
  }
  private connect() {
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
