import { workspaceTheme } from '../../shared/design';
import { HOME_PAGE } from '../../shared/pages/page';
import type { SourceSnapshot } from '../../shared/source-operations';
import { normalizeSourcePath, type ISourceProvider } from './common';

export class SnapshotSourceProvider implements ISourceProvider {
  private readonly files = new Map<string, string>();

  constructor(files: SourceSnapshot, page = HOME_PAGE) {
    normalizeSourcePath(page);
    for (const [file, content] of Object.entries(files)) {
      const normalized = normalizeSourcePath(file);
      if (normalized !== workspaceTheme && !normalized.startsWith(page + '/')) throw new Error('Source escapes requested page');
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
  async listFiles(directory: string) {
    const prefix = directory === '' ? '' : normalizeSourcePath(directory) + '/';
    return [...this.files.keys()].filter(file => file.startsWith(prefix));
  }
  watch() { return () => {}; }
}
