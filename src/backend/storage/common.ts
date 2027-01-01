import type { SourceChange } from '../../shared/source-operations';

export interface ISourceProvider {
  readFile(file: string): Promise<string>;
  listFiles(directory: string): Promise<string[]>;
  exists(file: string): Promise<boolean>;
  watch(listener: (changes: SourceChange[]) => void): () => void;
}

export function normalizeSourcePath(file: string) {
  if (typeof file !== 'string' || !file || file.startsWith('/') || /^[A-Za-z]:/.test(file) || file.includes('\\') || file.includes('\0') || file.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Invalid workspace source path: ' + file);
  }
  return file;
}
