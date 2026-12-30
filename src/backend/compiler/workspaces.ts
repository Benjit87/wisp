import type { SourceSnapshot } from '../../shared/source-operations';
import { isPageName } from '../../shared/pages/registry';
import { ModuleCompiler } from './compiler';
import { SnapshotSourceProvider } from '../storage/snapshot';

export async function compileBrowserPage(page: string, files: SourceSnapshot, coreVersion: string) {
  if (!isPageName(page)) throw new Error('Invalid page name');
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('Invalid source snapshot');
  const provider = new SnapshotSourceProvider(files, page);
  const compiler = new ModuleCompiler(provider, '/__local-modules/', 'browser/', coreVersion);
  const entry = await compiler.compile(page);
  return { entry, themeErrors:compiler.themeErrors, modules: compiler.getCompiledOutputs() };
}
