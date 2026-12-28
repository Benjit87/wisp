import { BrowserWorkspace, FilesystemWorkspace, type EditorWorkspace } from './workspace';
import { EditorOperationError, normalizeEditorPath, sourceExists, type FileOperation } from '../../shared/source-operations';
import { readCompilationStatus, readRevision, revisionOf } from '../runtime/local-storage';
import type { CompilationStatus } from '../../shared/diagnostics';

export type EditorResult<T> = { success: true; data: T } | { success: false; error: { code: string; message: string; path?: string } };
export interface DirectoryEntry { name: string; path: string; type: 'file' | 'directory' }
export interface SearchMatch { path: string; line: number; text: string }
export interface MutationResult { changedPaths: string[]; sourceRevision: string }

let workspacePromise: Promise<EditorWorkspace> | undefined;
let activeMode: 'indexeddb' | 'filesystem' | undefined;

export function bindEditorWorkspace(workspace: EditorWorkspace, mode: 'indexeddb' | 'filesystem', initialized: Promise<void>) {
  activeMode = mode;
  workspacePromise = initialized.then(() => workspace);
}

async function getWorkspace() {
  workspacePromise ??= (async () => {
    const mode = document.documentElement.dataset.sourceMode;
    activeMode = mode === 'filesystem' ? 'filesystem' : mode === 'indexeddb' ? 'indexeddb' : (await (await fetch('/__source-mode')).json()).mode;
    const workspace = activeMode === 'filesystem' ? new FilesystemWorkspace(() => {}, () => {}) : new BrowserWorkspace(() => {});
    await workspace.initialize();
    return workspace;
  })().catch(error => { workspacePromise = undefined; throw error; });
  return workspacePromise;
}

function failure(error: unknown): EditorResult<never> {
  return {
    success: false,
    error: error instanceof EditorOperationError
      ? {code:error.code, message:error.message, ...(error.path ? {path:error.path} : {})}
      : {code:'OPERATION_FAILED', message:error instanceof Error ? error.message : String(error)},
  };
}

async function run<T>(operation: (workspace: EditorWorkspace) => Promise<T>): Promise<EditorResult<T>> {
  try { return {success:true, data:await operation(await getWorkspace())}; }
  catch (error) { return failure(error); }
}

async function mutate(changes: FileOperation[]) {
  return run(workspace => workspace.applyChanges(changes));
}

export const editorAPI = {
  listDir(path: string = 'home'): Promise<EditorResult<DirectoryEntry[]>> {
    return run(async workspace => {
      const directory = normalizeEditorPath(path, true);
      const files = await workspace.snapshot();
      if (Object.hasOwn(files, directory) || !sourceExists(files, directory)) throw new EditorOperationError('NOT_FOUND', 'Directory not found', directory);
      const entries = new Map<string, DirectoryEntry>();
      for (const file of Object.keys(files)) {
        if (!file.startsWith(directory + '/')) continue;
        const segments = file.slice(directory.length + 1).split('/');
        const name = segments[0];
        entries.set(name, {name, path:directory + '/' + name, type:segments.length === 1 ? 'file' : 'directory'});
      }
      return [...entries.values()].sort((a,b) => a.name.localeCompare(b.name));
    });
  },
  readFile(path: string): Promise<EditorResult<{path: string; content: string}>> {
    return run(async workspace => {
      const file = normalizeEditorPath(path);
      const files = await workspace.snapshot();
      if (!Object.hasOwn(files, file)) throw new EditorOperationError('NOT_FOUND', 'File not found', file);
      return {path:file, content:files[file]};
    });
  },
  exists(path: string): Promise<EditorResult<{exists: boolean}>> {
    return run(async workspace => ({exists:sourceExists(await workspace.snapshot(), normalizeEditorPath(path, true))}));
  },
  createFile(path: string, content: string): Promise<EditorResult<MutationResult>> { return mutate([{type:'createFile',path,content}]); },
  writeFile(path: string, content: string): Promise<EditorResult<MutationResult>> { return mutate([{type:'writeFile',path,content}]); },
  editFile(path: string, oldText: string, newText: string): Promise<EditorResult<MutationResult>> { return mutate([{type:'editFile',path,oldText,newText}]); },
  renameFile(from: string, to: string): Promise<EditorResult<MutationResult>> { return mutate([{type:'renameFile',from,to}]); },
  deleteFile(path: string): Promise<EditorResult<MutationResult>> { return mutate([{type:'deleteFile',path}]); },
  applyChanges(changes: FileOperation[]): Promise<EditorResult<MutationResult>> { return mutate(changes); },
  searchFiles(query: string, path = 'home'): Promise<EditorResult<SearchMatch[]>> {
    return run(async workspace => {
      if (typeof query !== 'string' || !query) throw new EditorOperationError('INVALID_ARGUMENT', 'Search query must not be empty');
      const scope = normalizeEditorPath(path, true);
      const files = await workspace.snapshot();
      if (!sourceExists(files, scope)) throw new EditorOperationError('NOT_FOUND', 'Search path not found', scope);
      return Object.entries(files).flatMap(([file,content]) => {
        if (file !== scope && !file.startsWith(scope + '/')) return [];
        return content.split('\n').flatMap((text,index) => text.includes(query) ? [{path:file,line:index+1,text}] : []);
      });
    });
  },
  getDiagnostics(): Promise<EditorResult<CompilationStatus>> {
    return run(async workspace => {
      if (activeMode === 'filesystem') {
        const response = await fetch('/__filesystem-diagnostics');
        if (!response.ok) throw new Error('Could not retrieve diagnostics');
        return response.json() as Promise<CompilationStatus>;
      }
      const coreVersion = document.documentElement.dataset.coreVersion ?? '';
      const sourceRevision = await revisionOf(await workspace.snapshot());
      const status = await readCompilationStatus(coreVersion);
      if (status?.sourceRevision === sourceRevision) return status;
      const revision = await readRevision('home', coreVersion);
      return {status:revision?.sourceRevision === sourceRevision ? 'succeeded' : 'pending', sourceRevision, diagnostics:[]};
    });
  },
};
