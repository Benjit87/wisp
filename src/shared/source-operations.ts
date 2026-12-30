import { assertHomeFile, HOME_ENTRY, isWorkspaceSource } from './pages/page';

export type SourceSnapshot = Record<string, string>;
export type SourceChange = { path: string; type: 'create' | 'update' | 'delete'; content?: string };
export type FileOperation =
  | { type: 'createFile' | 'writeFile'; path: string; content: string }
  | { type: 'editFile'; path: string; oldText: string; newText: string }
  | { type: 'renameFile'; from: string; to: string }
  | { type: 'deleteFile'; path: string };

export class EditorOperationError extends Error {
  constructor(public readonly code: string, message: string, public readonly path?: string) {
    super(message);
  }
}

export function normalizeEditorPath(path: string, directory = false) {
  if (directory && (path === 'home/' || path === 'home')) return 'home';
  const normalized = directory && typeof path === 'string' ? path.replace(/\/$/, '') : path;
  try { assertHomeFile(normalized, 'write'); }
  catch (error) { throw new EditorOperationError('INVALID_PATH', String(error), path); }
  return normalized;
}

export function sourceExists(files: SourceSnapshot, path: string) {
  return Object.hasOwn(files, path) || Object.keys(files).some(file => file.startsWith(path + '/'));
}

function requireFile(files: SourceSnapshot, path: string) {
  if (!Object.hasOwn(files, path)) throw new EditorOperationError('NOT_FOUND', 'File not found: ' + path, path);
  return files[path];
}

function requireDestination(files: SourceSnapshot, path: string) {
  if (sourceExists(files, path) || Object.keys(files).some(file => path.startsWith(file + '/'))) {
    throw new EditorOperationError('ALREADY_EXISTS', 'File or directory already exists: ' + path, path);
  }
}

function requireText(value: unknown, name: string) {
  if (typeof value !== 'string') throw new EditorOperationError('INVALID_ARGUMENT', name + ' must be a string');
}

function protect(path: string) {
  if (path === HOME_ENTRY) throw new EditorOperationError('PROTECTED_FILE', 'The Home entry cannot be deleted or renamed', path);
}

export function workingSources(files: SourceSnapshot): SourceSnapshot {
  return Object.fromEntries(Object.entries(files).filter(([file]) => isWorkspaceSource(file)).sort(([a], [b]) => a.localeCompare(b)));
}

export function applySourceOperations(files: SourceSnapshot, changes: FileOperation[]) {
  if (!Array.isArray(changes)) throw new EditorOperationError('INVALID_ARGUMENT', 'changes must be an array');
  const next = { ...files };
  for (const change of changes) {
    if (!change || typeof change !== 'object') throw new EditorOperationError('INVALID_ARGUMENT', 'Invalid file operation');
    if (change.type === 'renameFile') {
      const from = normalizeEditorPath(change.from);
      const to = normalizeEditorPath(change.to);
      protect(from);
      protect(to);
      const content = requireFile(next, from);
      requireDestination(next, to);
      next[to] = content;
      delete next[from];
      continue;
    }
    const path = normalizeEditorPath(change.path);
    switch (change.type) {
      case 'createFile':
        requireText(change.content, 'content');
        requireDestination(next, path);
        next[path] = change.content;
        break;
      case 'writeFile':
        requireFile(next, path);
        requireText(change.content, 'content');
        next[path] = change.content;
        break;
      case 'editFile': {
        const source = requireFile(next, path);
        requireText(change.oldText, 'oldText');
        requireText(change.newText, 'newText');
        if (!change.oldText) throw new EditorOperationError('INVALID_ARGUMENT', 'oldText must not be empty', path);
        const start = source.indexOf(change.oldText);
        if (start < 0) throw new EditorOperationError('NO_MATCH', 'Text not found', path);
        if (source.indexOf(change.oldText, start + 1) >= 0) throw new EditorOperationError('AMBIGUOUS_MATCH', 'Text matches more than once', path);
        next[path] = source.slice(0, start) + change.newText + source.slice(start + change.oldText.length);
        break;
      }
      case 'deleteFile':
        protect(path);
        requireFile(next, path);
        delete next[path];
        break;
      default: throw new EditorOperationError('INVALID_ARGUMENT', 'Unknown file operation');
    }
  }
  const changedPaths = [...new Set([...Object.keys(files), ...Object.keys(next)])].filter(path => files[path] !== next[path]).sort();
  return { files: next, changedPaths };
}
