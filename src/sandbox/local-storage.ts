import { workspaceTheme } from '../shared/design';
import { discoverPageRoutes } from '../shared/pages/registry';
import { compiledStatus, type CompilationStatus } from '../shared/diagnostics';
import { assertHomeFile, HOME_ENTRY, isHomeSource } from '../shared/pages/page';
import { workingSources, type SourceSnapshot } from '../shared/source-operations';

export type LocalEvent = { type: 'sources'; pages: string[] } | { type: 'compiled'; page: string; coreVersion: string; sourceRevision: string; url?: string; error?: string; unavailable?: boolean };
export interface LocalRevision {
  page: string;
  sourceRevision: string;
  coreVersion: string;
  entry: string;
  themeErrors?: string[];
  modules: string[];
}

export function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('wisp-browser-workspace', 2);
    request.onupgradeneeded = () => {
      const database = request.result;
      for (const store of ['workspace', 'modules', 'revisions']) {
        if (!database.objectStoreNames.contains(store)) database.createObjectStore(store);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function resultOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function transactionDone(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export function publishLocal(event: LocalEvent) {
  const channel = new BroadcastChannel('wisp-local-workspace');
  channel.postMessage(event);
  channel.close();
}

export function subscribeLocal(listener: (event: LocalEvent) => void) {
  const channel = new BroadcastChannel('wisp-local-workspace');
  channel.onmessage = event => listener(event.data);
  return () => channel.close();
}

export async function loadHomeTemplate(): Promise<SourceSnapshot> {
  const response = await fetch('/__workspace-template', { cache: 'no-store' });
  if (!response.ok) throw new Error('Could not load workspace template');
  const files = await response.json();
  if (!files || typeof files !== 'object' || Array.isArray(files) || !Object.hasOwn(files, HOME_ENTRY)) {
    throw new Error('Invalid Home template: missing ' + HOME_ENTRY);
  }
  for (const [file, content] of Object.entries(files)) {
    assertHomeFile(file, 'write');
    if (typeof content !== 'string') throw new Error('Invalid template content for ' + file);
  }
  return files;
}

export async function readSources(database?: IDBDatabase): Promise<SourceSnapshot> {
  const db = database ?? await openDatabase();
  try {
    const saved = await resultOf(db.transaction('workspace').objectStore('workspace').get('files')) as SourceSnapshot | undefined;
    // Upgrade untouched starter versions; leave user-authored Home files intact.
    // Any user-authored Home source is preserved.
    const legacyStarter = saved && Object.hasOwn(saved, HOME_ENTRY) &&
      ['f772fd757173eeb682474a2d4c323f5028c6b414705b4d601ff7f1a8986a890b', 'ee644b0c1df44ffebc90ed65bb5d2669c1175734b793b2717304df8ba5c01a67']
        .includes(await revisionOf({[HOME_ENTRY]: saved[HOME_ENTRY]}));
    if (saved && Object.hasOwn(saved, HOME_ENTRY) && !legacyStarter) return saved;
    const files = await loadHomeTemplate();
    // Another tab may have initialized or edited the workspace during the fetch.
    const transaction = db.transaction('workspace', 'readwrite');
    const completion = transactionDone(transaction);
    const store = transaction.objectStore('workspace');
    const existing = await resultOf(store.get('files')) as SourceSnapshot | undefined;
    const next = {...files, ...existing};
    const replaceStarter = legacyStarter && existing?.[HOME_ENTRY] === saved?.[HOME_ENTRY];
    if (replaceStarter) next[HOME_ENTRY] = files[HOME_ENTRY];
    const changed = !existing || !Object.hasOwn(existing, HOME_ENTRY) || replaceStarter;
    if (changed) store.put(next, 'files');
    await completion;
    if (changed) publishLocal({type:'sources', pages:['home']});
    return next;
  } finally { if (!database) db.close(); }
}

export type SourceUpdate = (latest: SourceSnapshot) => { files: SourceSnapshot; changedPaths: string[] };

export async function updateSources(database: IDBDatabase, update: SourceUpdate) {
  // Read and stage in the same transaction so a second tab cannot interleave a write.
  const transaction = database.transaction('workspace', 'readwrite');
  const completion = transactionDone(transaction);
  const store = transaction.objectStore('workspace');
  try {
    const latest = (await resultOf(store.get('files')) as SourceSnapshot | undefined) ?? {};
    const result = update(latest);
    if (result.changedPaths.length) store.put(result.files, 'files');
    await completion;
    return result;
  } catch (error) {
    await completion.catch(() => {});
    throw error;
  }
}

export function replaceHome(template: SourceSnapshot): SourceUpdate {
  return latest => {
    const other = Object.fromEntries(Object.entries(latest).filter(([path]) => !isHomeSource(path)));
    const files = { ...other, ...Object.fromEntries(Object.entries(template).filter(([file]) => isHomeSource(file))) };
    const paths = new Set([...Object.keys(workingSources(latest)), ...Object.keys(template)]);
    return { files, changedPaths: [...paths].filter(path => latest[path] !== files[path]).sort() };
  };
}

export function sourcePages(files: SourceSnapshot) {
  return discoverPageRoutes(Object.keys(files).filter(isHomeSource));
}

export function pageSnapshot(files: SourceSnapshot, page: string) {
  return Object.fromEntries(Object.entries(files).filter(([file]) => file === workspaceTheme || file.startsWith(page + '/')).sort(([a], [b]) => a.localeCompare(b)));
}

export async function revisionOf(files: SourceSnapshot) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(files)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function readRevision(page: string, coreVersion: string) {
  const db = await openDatabase();
  try { return await resultOf(db.transaction('revisions').objectStore('revisions').get(page + ':' + coreVersion)) as LocalRevision | undefined; }
  finally { db.close(); }
}

export async function readCompilationStatus(coreVersion: string) {
  const db = await openDatabase();
  try {
    const status = await resultOf(db.transaction('workspace').objectStore('workspace').get('diagnostics:' + coreVersion)) as CompilationStatus | undefined;
    return status;
  } finally { db.close(); }
}

export async function storeCompilationStatus(coreVersion: string, snapshot: SourceSnapshot, status: CompilationStatus) {
  const db = await openDatabase();
  try {
    const transaction = db.transaction('workspace', 'readwrite');
    const done = transactionDone(transaction);
    const store = transaction.objectStore('workspace');
    const current = await resultOf(store.get('files')) as SourceSnapshot | undefined;
    if (current && JSON.stringify(pageSnapshot(current, 'home')) === JSON.stringify(snapshot)) {
      store.put(status, 'diagnostics:' + coreVersion);
    }
    await done;
  } finally { db.close(); }
}

export async function storeCompilation(page: string, snapshot: SourceSnapshot, revision: LocalRevision, modules: Record<string, string>) {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(['workspace', 'modules', 'revisions'], 'readwrite');
    const done = transactionDone(transaction);
    const current = await resultOf(transaction.objectStore('workspace').get('files')) as SourceSnapshot | undefined;
    if (!current || !Object.hasOwn(current, page + '/index.tsx') || JSON.stringify(pageSnapshot(current, page)) !== JSON.stringify(snapshot)) {
      await done;
      return false;
    }
    const store = transaction.objectStore('modules');
    for (const [url, code] of Object.entries(modules)) store.put(code, url);
    transaction.objectStore('revisions').put(revision, page + ':' + revision.coreVersion);
    transaction.objectStore('workspace').put(compiledStatus(revision.sourceRevision, revision.themeErrors), 'diagnostics:' + revision.coreVersion);
    await done;
    return true;
  } finally { db.close(); }
}

export async function removePageModules(page: string, transaction: IDBTransaction) {
  const store = transaction.objectStore('modules');
  const prefix = '/__local-modules/' + encodeURIComponent(page) + '/';
  const keys = await resultOf(store.getAllKeys());
  for (const key of keys) if (typeof key === 'string' && key.startsWith(prefix)) store.delete(key);
  const revisions = transaction.objectStore('revisions');
  for (const key of await resultOf(revisions.getAllKeys())) {
    if (typeof key === 'string' && (key === page || key.startsWith(page + ':'))) revisions.delete(key);
  }
}
