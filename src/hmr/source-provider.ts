import { readFile, readdir, realpath, stat, lstat, mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import chokidar from 'chokidar';

export type SourceChange = { path: string; type: 'create' | 'update' | 'delete'; content?: string };
export interface SourceProvider {
  readFile(file: string): Promise<string>;
  listFiles(directory: string): Promise<string[]>;
  exists(file: string): Promise<boolean>;
  watch(listener: (changes: SourceChange[]) => void): () => void;
}

export function normalizeSourcePath(file: string) {
  if (!file || path.posix.isAbsolute(file) || file.includes('\\') || file.includes('\0') || file.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Invalid workspace source path: ' + file);
  }
  return file;
}

export class FileSystemSourceProvider implements SourceProvider {
  constructor(private readonly root = path.resolve('src/pages')) {}
  private async resolve(file: string) {
    const resolved = await realpath(path.join(this.root, normalizeSourcePath(file)));
    const root = await realpath(this.root);
    if (!resolved.startsWith(root + path.sep)) throw new Error('Source escapes workspace');
    const owner = file.split('/')[0];
    const actualOwner = path.relative(root, resolved).split(path.sep)[0];
    if (owner !== actualOwner) throw new Error('Page imports must remain inside their owning page');
    return resolved;
  }
  async readFile(file: string) { return readFile(await this.resolve(file), 'utf8'); }
  async exists(file: string) {
    try { return (await stat(await this.resolve(file))).isFile(); }
    catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return false;
      throw error;
    }
  }
  async listFiles(directory: string) {
    const files: string[] = [];
    const walk = async (dir: string) => {
      let entries;
      try { entries = await readdir(dir ? await this.resolve(dir) : this.root, { withFileTypes: true }); }
      catch (error) {
        if (dir && (error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      for (const entry of entries) {
        const file = dir ? dir + '/' + entry.name : entry.name;
        if (entry.isDirectory()) await walk(file);
        else if (entry.isFile()) files.push(file);
      }
    };
    await walk(directory);
    return files;
  }
  private async writablePath(file: string, createParents = false) {
    normalizeSourcePath(file);
    if (!/^[a-zA-Z0-9_-]+\/.*\.(tsx?|jsx?|css)$/.test(file)) throw new Error('Invalid page source file');
    const root = await realpath(this.root);
    const parts = file.split('/');
    let current = root;
    for (const part of parts.slice(0, -1)) {
      current = path.join(current, part);
      try {
        const entry = await lstat(current);
        if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('Invalid source directory');
      } catch (error) {
        if (!createParents || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        await mkdir(current);
      }
    }
    const target = path.join(current, parts.at(-1)!);
    try {
      const entry = await lstat(target);
      if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('Invalid source file');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return target;
  }
  async write(file: string, content: string, expected: string | null) {
    const current = await this.exists(file) ? await this.readFile(file) : null;
    if (current !== expected) throw new Error('Source changed on disk: ' + file);
    await writeFile(await this.writablePath(file, true), content, { flag: expected === null ? 'wx' : 'w' });
  }
  async remove(file: string, expected: string) {
    if (await this.readFile(file) !== expected) throw new Error('Source changed on disk: ' + file);
    await unlink(await this.writablePath(file));
  }
  async rename(from: string, to: string, expected: string) {
    if (await this.readFile(from) !== expected) throw new Error('Source changed on disk: ' + from);
    const destination = await this.writablePath(to, true);
    if (await this.exists(to)) throw new Error('File already exists: ' + to);
    await rename(await this.writablePath(from), destination);
  }
  watch(listener: (changes: SourceChange[]) => void) {
    const watcher = chokidar.watch(this.root, { ignoreInitial: true, awaitWriteFinish: { stabilityThreshold: 75, pollInterval: 25 } });
    watcher.on('all', (event, filename) => {
      if (event === 'add' || event === 'change' || event === 'unlink') {
        listener([{ path: path.relative(this.root, filename).split(path.sep).join('/'), type: event === 'add' ? 'create' : event === 'unlink' ? 'delete' : 'update' }]);
      }
    });
    return () => { void watcher.close(); };
  }
}

export class BrowserSourceProvider implements SourceProvider {
  private files = new Map<string, string>();
  private listeners = new Set<(changes: SourceChange[]) => void>();
  private revision = -1;
  async readFile(file: string) {
    const content = this.files.get(normalizeSourcePath(file));
    if (content === undefined) throw new Error('Source file not found: ' + file);
    return content;
  }
  async exists(file: string) { return this.files.has(normalizeSourcePath(file)); }
  async listFiles(directory: string) { return [...this.files.keys()].filter(file => !directory || file.startsWith(directory + '/')); }
  watch(listener: (changes: SourceChange[]) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  snapshot(files: Record<string, string>, revision: number) {
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Invalid source revision');
    const next = new Map<string, string>();
    for (const [file, content] of Object.entries(files)) {
      if (typeof content !== 'string') throw new Error('Invalid source content');
      next.set(normalizeSourcePath(file), content);
    }
    const changes: SourceChange[] = [];
    for (const [file, content] of next) {
      if (this.files.get(file) !== content) changes.push({ path: file, type: this.files.has(file) ? 'update' : 'create', content });
    }
    for (const file of this.files.keys()) if (!next.has(file)) changes.push({ path: file, type: 'delete' });
    this.files = next;
    this.revision = revision;
    this.emit(changes);
  }
  apply(changes: SourceChange[], revision: number) {
    if (this.revision < 0 || revision !== this.revision + 1) throw new Error('Source synchronization lost');
    const next = new Map(this.files);
    for (const change of changes) {
      const file = normalizeSourcePath(change.path);
      if (change.type === 'delete') next.delete(file);
      else if ((change.type === 'create' || change.type === 'update') && typeof change.content === 'string') next.set(file, change.content);
      else throw new Error('Invalid source change');
    }
    this.files = next;
    this.revision = revision;
    this.emit(changes);
  }
  private emit(changes: SourceChange[]) { if (changes.length) for (const listener of this.listeners) listener(changes); }
}
