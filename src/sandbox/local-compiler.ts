import { compiledStatus, compilationError } from '../shared/diagnostics';
import { isPageName } from '../shared/pages/registry';
import { pageSnapshot, publishLocal, readRevision, readSources, revisionOf, storeCompilation, storeCompilationStatus } from './local-storage';

type Compilation = { url?: string; error?: string; unavailable?: boolean };
const inFlight = new Map<string, Promise<Compilation>>();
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

export class BackendUnavailable extends Error {}

export async function requestCompilation(snapshot: {
  page: string; files: Record<string, string>; sourceRevision: string; coreVersion: string;
}) {
  const signal = AbortSignal.timeout(15000);
  const request = {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify(snapshot),
    signal,
  };
  let response: Response;
  try {
    response = await fetch('/__compile-page', request);
  } catch (cause) {
    throw new BackendUnavailable('Compilation service unavailable', { cause });
  }
  if (response.status === 409) throw new Error('Core build changed. Reload the application.');
  if (response.status >= 500 || [404, 405, 408].includes(response.status) ||
      response.headers.get('content-type')?.includes('text/html')) {
    throw new BackendUnavailable('Compilation service unavailable');
  }
  const result = await response.json().catch((cause) => {
    if (signal.aborted || cause instanceof TypeError) throw new BackendUnavailable('Compilation interrupted', { cause });
    throw new Error('Invalid compilation response', { cause });
  });
  if (!response.ok) throw new Error(result.error ?? 'Compilation failed');
  return result;
}

export async function compileLocalPage(page: string): Promise<Compilation> {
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
      const result = await requestCompilation({page, files, sourceRevision, coreVersion:core});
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
      const unavailable = error instanceof BackendUnavailable;
      await storeCompilationStatus(core, files, {status:'failed', sourceRevision, diagnostics:[compilationError(error)]});
      publishLocal({type:'compiled', page, coreVersion:core, sourceRevision, unavailable, error:message});
      return {unavailable, error:message};
    }
  })();
  inFlight.set(key, compilation);
  try { return await compilation; } finally { inFlight.delete(key); }
}

export async function loadLocalPage(page: string) {
  await ensureModuleWorker();
  return compileLocalPage(page);
}
