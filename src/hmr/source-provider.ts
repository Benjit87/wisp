import { readFile, readdir, realpath, stat, lstat, mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import chokidar from 'chokidar';
import { applySourceOperations, workingSources, EditorOperationError, type FileOperation, type SourceSnapshot } from '../editor/source-operations';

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
  async readHomeSources() {
    const files = (await this.listFiles('home')).filter(file => /\.(tsx?|jsx?|css)$/.test(file));
    return workingSources(Object.fromEntries(await Promise.all(files.map(async file => [file, await this.readFile(file)]))));
  }

  async applyBatch(changes: FileOperation[], expected: SourceSnapshot) {
    const current = await this.readHomeSources();
    if (JSON.stringify(current) !== JSON.stringify(workingSources(expected))) {
      throw new EditorOperationError('CONFLICT', 'Source changed on disk. Reload the workspace and retry.');
    }
    const result = applySourceOperations(current, changes);
    const applied: string[] = [];
    try {
      for (const file of result.changedPaths) {
        applied.push(file);
        if (Object.hasOwn(result.files, file)) await this.write(file, result.files[file], current[file] ?? null);
        else await this.remove(file, current[file]);
      }
    } catch (error) {
      for (const file of applied.reverse()) {
        const exists = await this.exists(file);
        const actual = exists ? await this.readFile(file) : null;
        if (Object.hasOwn(current, file)) {
          if (actual !== current[file]) await this.write(file, current[file], actual);
        } else if (exists) await this.remove(file, actual!);
      }
      throw error;
    }
    return { files: workingSources(result.files), changedPaths: result.changedPaths };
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
  private readonly files = new Map<string, string>();

  constructor(files: Record<string, string>, page?: string) {
    for (const [file, content] of Object.entries(files)) {
      const normalized = normalizeSourcePath(file);
      if (page && !normalized.startsWith(page + '/')) throw new Error('Source escapes requested page');
      if (typeof content !== 'string') throw new Error('Invalid source content');
      this.files.set(normalized, content);
    }
  }
  async readFile(file: string) {
    const content = this.files.get(normalizeSourcePath(file));
    if (content === undefined) throw new Error('Source file not found: ' + file);
    return content;
  }
  async exists(file: string) { return this.files.has(normalizeSourcePath(file)); }
  async listFiles(directory: string) { return [...this.files.keys()].filter(file => !directory || file.startsWith(directory + '/')); }
  watch() { return () => {}; }
}
