import { type PageRoute } from '../shared/pages/registry';
import { isWorkspaceSource } from '../shared/pages/page';
import {
  loadHomeTemplate, openDatabase, readSources, updateSources, replaceHome,
  publishLocal, subscribeLocal, sourcePages, revisionOf, type SourceUpdate,
} from './local-storage';
import { compileLocalPage } from './local-compiler';
import {
  applySourceOperations, workingSources, normalizeEditorPath, EditorOperationError,
  type FileOperation, type SourceSnapshot,
} from '../shared/source-operations';

import { readWorkspaceFile, type EditorWorkspace } from '../frontend/editor/workspace';

export class SandboxWorkspace implements EditorWorkspace {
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

  listFiles() { return Object.keys(this.files).filter(isWorkspaceSource).sort(); }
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
