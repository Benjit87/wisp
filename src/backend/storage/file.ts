import { workspaceTheme } from '../../shared/design';
import { readFile, readdir, realpath, stat, lstat, mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import chokidar from 'chokidar';
import { applySourceOperations, workingSources, EditorOperationError, type FileOperation, type SourceChange, type SourceSnapshot } from '../../shared/source-operations';
import { assertHomeFile } from '../../shared/pages/page';
import { normalizeSourcePath, type ISourceProvider } from './common';

function conflict(file: string) {
  return new EditorOperationError('CONFLICT', 'Source changed on disk: ' + file, file);
}

export class FileSystemSourceProvider implements ISourceProvider {
  constructor(private readonly root = path.resolve('src/pages')) {}
  private async resolve(file: string) {
    const resolved = await realpath(path.join(this.root, normalizeSourcePath(file)));
    const root = await realpath(this.root);
    if (!resolved.startsWith(root + path.sep)) throw new Error('Source escapes workspace');
    if (file === workspaceTheme && resolved !== path.join(root, workspaceTheme)) throw new Error('Invalid theme path');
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
  private validateWrite(file: string) {
    normalizeSourcePath(file);
    assertHomeFile(file, 'write');
    if (!/\.(tsx?|jsx?|css)$/.test(file)) throw new Error('Invalid page source file');
  }

  private async writablePath(file: string, createParents = false) {
    this.validateWrite(file);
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
  private async checkExpected(file: string, expected: string | null) {
    const current = await this.exists(file) ? await this.readFile(file) : null;
    if (current !== expected) throw conflict(file);
  }

  async write(file: string, content: string, expected: string | null) {
    const target = await this.writablePath(file, true);
    await this.checkExpected(file, expected);
    try {
      await writeFile(target, content, { flag: expected === null ? 'wx' : 'w' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw conflict(file);
      throw error;
    }
  }
  async remove(file: string, expected: string) {
    assertHomeFile(file, 'delete');
    await this.removeExpected(file, expected);
  }

  private async removeExpected(file: string, expected: string) {
    const target = await this.writablePath(file);
    await this.checkExpected(file, expected);
    await unlink(target);
  }
  async rename(from: string, to: string, expected: string) {
    assertHomeFile(from, 'rename');
    assertHomeFile(to, 'rename');
    const source = await this.writablePath(from);
    const destination = await this.writablePath(to, true);
    await this.checkExpected(from, expected);
    await this.checkExpected(to, null);
    await rename(source, destination);
  }
  async readHomeSources() {
    const files = (await this.listFiles('home')).filter(file => /\.(tsx?|jsx?|css)$/.test(file));
    if (await this.exists(workspaceTheme)) files.push(workspaceTheme);
    return workingSources(Object.fromEntries(await Promise.all(files.map(async file => [file, await this.readFile(file)]))));
  }

  async applyBatch(changes: FileOperation[], expected: SourceSnapshot) {
    const current = await this.readHomeSources();
    if (JSON.stringify(current) !== JSON.stringify(workingSources(expected))) {
      throw new EditorOperationError('CONFLICT', 'Source changed on disk. Reload the workspace and retry.');
    }
    const result = applySourceOperations(current, changes);
    for (const file of result.changedPaths) this.validateWrite(file);
    const applied: string[] = [];
    try {
      for (const file of result.changedPaths) {
        if (Object.hasOwn(result.files, file)) await this.write(file, result.files[file], current[file] ?? null);
        else await this.remove(file, current[file]);
        applied.push(file);
      }
    } catch (error) {
      // Undo only completed changes, and only while our version is still on disk.
      const failures: unknown[] = [];
      for (const file of applied.reverse()) {
        try {
          if (Object.hasOwn(current, file)) {
            await this.write(file, current[file], result.files[file] ?? null);
          } else {
            // A failed batch may have created a previously missing Home entry.
            await this.removeExpected(file, result.files[file]);
          }
        } catch (failure) {
          failures.push(failure);
        }
      }
      if (failures.length) {
        throw new EditorOperationError('CONFLICT', 'Could not restore every file. Refresh before retrying. ' + [error, ...failures].join(' '));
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
