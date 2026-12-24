import { isPageName } from '../core/routes';
import { ModuleCompiler, type SourceTransform } from './compiler';
import { BrowserSourceProvider } from './browser-source';

export async function compileBrowserPage(page: string, files: Record<string, string>, coreVersion: string, transform: SourceTransform) {
  if (!isPageName(page)) throw new Error('Invalid page name');
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('Invalid source snapshot');
  const provider = new BrowserSourceProvider(files, page);
  const compiler = new ModuleCompiler(provider, transform, '/__local-modules/', 'browser/', coreVersion);
  const entry = await compiler.compile(page);
  return { entry, modules: compiler.getCompiledOutputs() };
}
