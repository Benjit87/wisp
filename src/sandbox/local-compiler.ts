import { compiledStatus, compilationError } from '../shared/diagnostics';
import { isPageName } from '../shared/pages/registry';
import { pageSnapshot, publishLocal, readRevision, readSources, revisionOf, storeCompilation, storeCompilationStatus } from './local-storage';

const inFlight = new Map<string, Promise<{url?: string; error?: string}>>();
const coreVersion = () => document.documentElement.dataset.coreVersion ?? '';

export async function ensureModuleWorker() {
  if (!navigator.serviceWorker) throw new Error('Service Worker support is required for local page modules');
  await navigator.serviceWorker.register('/wisp-module-worker.js', {scope: '/'});
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise<void>(resolve => {
      const onChange = () => {
        if (!navigator.serviceWorker.controller) return;
        navigator.serviceWorker.removeEventListener('controllerchange', onChange);
        resolve();
      };
      navigator.serviceWorker.addEventListener('controllerchange', onChange);
      onChange();
    });
  }
}

export async function compileLocalPage(page: string): Promise<{url?: string; error?: string}> {
  if (!isPageName(page)) return {error:'Page not found'};
  const files = pageSnapshot(await readSources(), page);
  if (!Object.hasOwn(files, page + '/index.tsx')) return {error:'Page not found'};
  const sourceRevision = await revisionOf(files);
  const core = coreVersion();
  const cached = await readRevision(page, core);
  const compatible = cached?.coreVersion === core ? cached : undefined;
  if (compatible?.sourceRevision === sourceRevision) {
    await storeCompilationStatus(core, files, compiledStatus(sourceRevision, compatible.themeErrors));
    return {url:compatible.entry};
  }
  const key = page + ':' + core + ':' + sourceRevision;
  const existing = inFlight.get(key);
  if (existing) return existing;
  const compilation = (async () => {
    try {
      await storeCompilationStatus(core, files, {status:'compiling', sourceRevision, diagnostics:[]});
      const response = await fetch('/__compile-page', {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({page, files, sourceRevision, coreVersion:core}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Compilation failed');
      if (result.coreVersion !== core || result.sourceRevision !== sourceRevision || !result.entry || !result.modules) throw new Error('Invalid compilation result');
      const saved = await storeCompilation(page, files, {
        page, sourceRevision, coreVersion:core, entry:result.entry, themeErrors:result.themeErrors, modules:Object.keys(result.modules),
      }, result.modules);
      if (!saved) return {};
      publishLocal({type:'compiled', page, coreVersion:core, sourceRevision, url:result.entry});
      return {url:result.entry};
    } catch (error) {
      const current = pageSnapshot(await readSources(), page);
      if (JSON.stringify(current) !== JSON.stringify(files)) return {};
      const message = String(error);
      await storeCompilationStatus(core, files, {status:'failed', sourceRevision, diagnostics:[compilationError(error)]});
      publishLocal({type:'compiled', page, coreVersion:core, sourceRevision, error:message});
      return {url:compatible?.entry, error:message};
    }
  })();
  inFlight.set(key, compilation);
  try { return await compilation; } finally { inFlight.delete(key); }
}

export async function loadLocalPage(page: string) {
  await ensureModuleWorker();
  return compileLocalPage(page);
}
