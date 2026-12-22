import { type PageRoute } from '../core/routes';
import { isCorePageSource } from '../core/page-source';
export type FileChange = { path: string; type: 'create' | 'update' | 'delete'; content?: string };
type Snapshot = Record<string, string>;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('wisp-browser-workspace', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspace');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readWorkspaceSources(database: IDBDatabase): Promise<Snapshot> {
  const saved = await new Promise<Snapshot | undefined>((resolve, reject) => {
    const request = database.transaction('workspace').objectStore('workspace').get('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (saved) return saved;
  const response = await fetch('/__workspace-template');
  if (!response.ok) throw new Error('Could not load workspace template');
  const files: Snapshot = await response.json();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction('workspace', 'readwrite');
    transaction.objectStore('workspace').put(files, 'files');
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  return files;
}

export async function bootstrapBrowserSources() {
  const database = await openDatabase();
  try {
    const files = await readWorkspaceSources(database);
    return Object.fromEntries(Object.entries(files).filter(([file]) => !isCorePageSource(file)));
  } finally { database.close(); }
}

export class BrowserWorkspace {
  private files: Snapshot = {};
  private database!: IDBDatabase;
  private socket?: WebSocket;
  private revision = 0;
  private pending = new Map<string, FileChange>();
  private timer?: ReturnType<typeof setTimeout>;
  private sending = false;
  private writes = Promise.resolve();
  private synced = false;
  constructor(private readonly onStatus: (message: string) => void, private readonly onRegistry: (pages: PageRoute[]) => void = () => {}) {}

  async initialize() {
    this.database = await openDatabase();
    this.files = await readWorkspaceSources(this.database);
    this.connect();
  }

  listFiles() { return Object.keys(this.files).filter(file => !isCorePageSource(file)).sort(); }
  readFile(file: string) { return this.files[file]; }

  writeFile(file: string, content: string) {
    return this.change([{ path: file, type: Object.hasOwn(this.files, file) ? 'update' : 'create', content }]);
  }
  removeFile(file: string) { return this.change([{ path: file, type: 'delete' }]); }
  renameFile(from: string, to: string) {
    if (Object.hasOwn(this.files, to)) return Promise.reject(new Error('File already exists'));
    return this.change([{ path: to, type: 'create', content: this.files[from] }, { path: from, type: 'delete' }]);
  }

  private change(changes: FileChange[]) {
    const operation = this.writes.then(async () => {
      const next = { ...this.files };
      for (const change of changes) {
        if (isCorePageSource(change.path)) throw new Error('Home is a core page');
        if (!change.path || change.path.includes('\\') || change.path.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Invalid source path');
        if (change.type === 'delete') delete next[change.path];
        else next[change.path] = change.content!;
      }
      await this.persist(next);
      this.files = next;
      for (const change of changes) this.pending.set(change.path, change);
      this.schedule();
    });
    this.writes = operation.catch(() => {});
    return operation;
  }

  private persist(files: Snapshot) {
    return new Promise<void>((resolve, reject) => {
      const transaction = this.database.transaction('workspace', 'readwrite');
      transaction.objectStore('workspace').put(files, 'files');
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  private connect() {
    this.socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/__workspace-hmr`);
    this.socket.onopen = () => this.snapshot();
    this.socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.type === 'page-registry') { this.onRegistry(message.pages); return; }
      if (message.type === 'ack' && message.revision === this.revision) {
        this.sending = false;
        this.synced = true;
        this.onStatus('Saved · connected');
        this.schedule();
      } else if (message.type === 'resync') this.snapshot();
      else if (message.error) this.onStatus(message.error);
    };
    this.socket.onclose = () => {
      this.synced = false;
      this.sending = false;
      this.onStatus('Offline · changes saved locally');
      setTimeout(() => { void fetch('/editor').then(() => this.connect()).catch(() => this.connect()); }, 750);
    };
  }
  private snapshot() {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.synced = false;
    this.sending = true;
    this.pending.clear();
    this.socket.send(JSON.stringify({ type: 'snapshot', revision: ++this.revision, files: Object.fromEntries(Object.entries(this.files).filter(([file]) => !isCorePageSource(file))) }));
    this.onStatus('Synchronizing…');
  }
  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.synced || this.sending || !this.pending.size || this.socket?.readyState !== WebSocket.OPEN) return;
      const changes = [...this.pending.values()];
      this.pending.clear();
      this.sending = true;
      this.socket.send(JSON.stringify({ type: 'delta', revision: ++this.revision, changes }));
      this.onStatus('Compiling…');
    }, 300);
  }
}

export interface EditorWorkspace {
  initialize(): Promise<void>;
  listFiles(): string[];
  readFile(file: string): string;
  writeFile(file: string, content: string): Promise<void>;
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
  listFiles() { return Object.keys(this.files).filter(file => !isCorePageSource(file)).sort(); }
  readFile(file: string) { return this.files[file]; }
  writeFile(file: string, content: string) {
    return this.enqueue(() => {
      if (this.blocked.has(file)) throw new Error('Resolve disk conflict before saving: ' + file);
      return this.edit({ type: 'write', path: file, content, expected: this.files[file] ?? null });
    });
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
