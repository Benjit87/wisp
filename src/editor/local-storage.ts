import { discoverPageRoutes } from '../core/routes';
import { isCorePageSource } from '../core/page-source';

export type SourceSnapshot = Record<string, string>;
export type LocalEvent = { type: 'sources'; pages: string[] } | { type: 'compiled'; page: string; coreVersion: string; sourceRevision: string; url?: string; error?: string };
export interface LocalRevision {
  page: string;
  sourceRevision: string;
  coreVersion: string;
  entry: string;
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

export async function readSources(database?: IDBDatabase): Promise<SourceSnapshot> {
  const db = database ?? await openDatabase();
  try {
    const saved = await resultOf(db.transaction('workspace').objectStore('workspace').get('files')) as SourceSnapshot | undefined;
    if (saved) return saved;
    const response = await fetch('/__workspace-template');
    if (!response.ok) throw new Error('Could not load workspace template');
    const files: SourceSnapshot = await response.json();
    // Another tab may have initialized or edited the workspace during the fetch.
    const transaction = db.transaction('workspace', 'readwrite');
    const completion = transactionDone(transaction);
    const store = transaction.objectStore('workspace');
    const existing = await resultOf(store.get('files')) as SourceSnapshot | undefined;
    if (!existing) store.put(files, 'files');
    await completion;
    return existing ?? files;
  } finally { if (!database) db.close(); }
}

export function sourcePages(files: SourceSnapshot) {
  return discoverPageRoutes(Object.keys(files).filter(file => !isCorePageSource(file)));
}

export function pageSnapshot(files: SourceSnapshot, page: string) {
  return Object.fromEntries(Object.entries(files).filter(([file]) => file.startsWith(page + '/')).sort(([a], [b]) => a.localeCompare(b)));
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
