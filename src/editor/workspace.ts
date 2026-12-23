import { type PageRoute } from '../core/routes';
import { assertHomeFile, isHomeSource } from '../core/page-source';
export type FileChange = { path: string; type: 'create' | 'update' | 'delete'; content?: string };
type Snapshot = Record<string, string>;

import { openDatabase, readSources, resultOf, transactionDone, publishLocal, subscribeLocal, sourcePages, removePageModules } from './local-storage';
import { compileLocalPage } from './local-compiler';
import { isPageName } from '../core/routes';

export class BrowserWorkspace {
  private files: Snapshot = {};
  private database!: IDBDatabase;
  private writes = Promise.resolve();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  constructor(
    private readonly onStatus: (message: string) => void,
    private readonly onRegistry: (pages: PageRoute[]) => void = () => {},
    private readonly onChange: (previous: Snapshot, current: Snapshot) => void = () => {},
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
        this.onChange(Object.fromEntries(Object.entries(previous).filter(([file]) => isHomeSource(file))), Object.fromEntries(Object.entries(this.files).filter(([file]) => isHomeSource(file))));
      });
      this.writes = refresh.catch(error => this.onStatus(String(error)));
    });
    window.addEventListener('online', () => this.scheduleAll());
    this.scheduleAll();
    this.onStatus('Local workspace ready');
  }

  listFiles() { return Object.keys(this.files).filter(isHomeSource).sort(); }
  readFile(file: string) { return this.files[file]; }
  writeFile(file: string, content: string) {
    return this.change([{ path: file, type: Object.hasOwn(this.files, file) ? 'update' : 'create', content }]);
  }
  createFile(file: string, content: string) {
    return this.change([{ path: file, type: 'create', content }], true);
  }
  removeFile(file: string) { return this.change([{ path: file, type: 'delete' }]); }
  async renameFile(from: string, to: string) {
    assertHomeFile(from, 'rename');
    assertHomeFile(to, 'rename');
    return this.change([{ path: to, type: 'create', content: this.files[from] }, { path: from, type: 'delete' }], true);
  }

  private change(changes: FileChange[], exclusiveCreate = false) {
    const operation = this.writes.then(async () => {
      for (const change of changes) {
        assertHomeFile(change.path, change.type === 'delete' ? 'delete' : 'write');
      }
      const transaction = this.database.transaction(['workspace', 'modules', 'revisions'], 'readwrite');
      const completion = transactionDone(transaction);
      const store = transaction.objectStore('workspace');
      const latest = await resultOf(store.get('files')) as Snapshot | undefined;
      const next = {...latest};
      for (const change of changes) {
        if (exclusiveCreate && change.type === 'create' && Object.hasOwn(next, change.path)) {
          await completion;
          throw new Error('File already exists: ' + change.path);
        }
        if (change.type === 'delete') delete next[change.path];
        else next[change.path] = change.content!;
      }
      store.put(next, 'files');
      const pages = [...new Set(changes.map(change => change.path.split('/')[0]))].filter(isPageName);
      for (const page of pages) {
        if (!Object.hasOwn(next, page + '/index.tsx')) await removePageModules(page, transaction);
      }
      await completion;
      this.files = next;
      this.onRegistry(sourcePages(next));
      publishLocal({type:'sources', pages});
      for (const page of pages) this.schedule(page);
      this.onStatus('Saved locally');
    });
    this.writes = operation.catch(() => {});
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
  listFiles(): string[];
  readFile(file: string): string;
  writeFile(file: string, content: string): Promise<void>;
  createFile(file: string, content: string): Promise<void>;
  removeFile(file: string): Promise<void>;
  renameFile(from: string, to: string): Promise<void>;
}

export class FilesystemWorkspace implements EditorWorkspace {
  private files: Snapshot = {};
  private queue = Promise.resolve();
  private blocked = new Set<string>();
  constructor(
    private readonly onStatus: (message: string) => void,
    private readonly onChange: (previous: Snapshot, current: Snapshot) => void,
    private readonly onRegistry: (pages: PageRoute[]) => void = () => {},
  ) {}
  async initialize() {
    await this.refresh();
    this.connect();
  }
  listFiles() { return Object.keys(this.files).filter(isHomeSource).sort(); }
  readFile(file: string) { return this.files[file]; }
  writeFile(file: string, content: string) {
    return this.enqueue(() => {
      if (this.blocked.has(file)) throw new Error('Resolve disk conflict before saving: ' + file);
      return this.edit({ type: 'write', path: file, content, expected: this.files[file] ?? null });
    });
  }
  createFile(file: string, content: string) {
    return this.enqueue(() => this.edit({ type: 'write', path: file, content, expected: null }));
  }
  resolveConflict(file: string, content?: string) {
    this.blocked.delete(file);
    return content === undefined ? Promise.resolve() : this.writeFile(file, content);
  }
  removeFile(file: string) {
    return this.enqueue(() => this.edit({ type: 'delete', path: file, expected: this.files[file] }));
  }
  renameFile(from: string, to: string) {
    return this.enqueue(() => this.edit({ type: 'rename', path: from, to, expected: this.files[from] }));
  }
  private enqueue(action: () => Promise<void>) {
    const task = this.queue.then(action);
    this.queue = task.catch(() => {});
    return task;
  }
  private async edit(edit: { type: string; path: string; to?: string; content?: string; expected: string | null }) {
    assertHomeFile(edit.path, edit.type === 'rename' ? 'rename' : edit.type === 'delete' ? 'delete' : 'write');
    if (edit.to) assertHomeFile(edit.to, 'rename');
    const response = await fetch('/__filesystem-edit', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(edit) });
    const result = await response.json();
    if (!response.ok) {
      this.blocked.add(edit.path);
      await this.refresh();
      throw new Error(result.error);
    }
    const previous = this.files;
    const next = {...previous};
    if (edit.type === 'write') next[edit.path] = edit.content!;
    else {
      delete next[edit.path];
      if (edit.type === 'rename') next[edit.to!] = edit.expected!;
    }
    this.files = next;
    this.onStatus('Saved to disk');
  }
  private async refresh() {
    const response = await fetch('/__filesystem-files');
    if (!response.ok) throw new Error('Could not read filesystem workspace');
    const current: Snapshot = await response.json();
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
