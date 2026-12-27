import path from 'node:path';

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
