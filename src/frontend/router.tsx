import React, { useEffect, useRef, useState } from 'react';
import { ChatOverlay } from './agent/overlay';
import { connectHMR, loadPage, type PageUpdate } from './runtime/hmr-client';

import { HOME_PAGE } from '../shared/page-source';
import { resolvePageRoute, type PageRoute } from '../shared/routes';
import { readSources, sourcePages, subscribeLocal, pageSnapshot, revisionOf } from './runtime/local-storage';
import { ensureModuleWorker, loadLocalPage } from './runtime/local-compiler';

type PageComponent = React.ComponentType;

export function App() {
  const staticHome = document.documentElement.dataset.staticHome;
  const [connected, setConnected] = useState<boolean | undefined>(staticHome ? undefined : true);
  const [pages, setPages] = useState<PageRoute[]>();
  const [path, setPath] = useState(location.pathname);
  const [page, setPage] = useState<{ Component: PageComponent; family: unknown; revision: number }>();
  const [error, setError] = useState<string>();
  const workspace = document.documentElement.dataset.sourceMode === 'indexeddb';
  const registry = connected === false ? [{ name: HOME_PAGE, route: '/' }] : pages;
  const pageName = resolvePageRoute(path, registry);

  useEffect(() => {
    if (!staticHome) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      let available = false;
      try {
        const response = await fetch('/__health', {cache: 'no-store', signal: AbortSignal.timeout(3000)});
        if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
          const status = await response.json();
          available = status.mode === document.documentElement.dataset.sourceMode && status.coreVersion === document.documentElement.dataset.coreVersion;
        }
      } catch {
        // A static host may have no live service.
      }
      if (stopped) return;
      setConnected(available);
      timer = setTimeout(check, 15000);
    };
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [staticHome]);
  const active = useRef(pageName);
  active.current = pageName;
  const generation = useRef(0);

  useEffect(() => {
    const onPopState = () => setPath(location.pathname);
    window.addEventListener('popstate', onPopState);
    if (!connected) {
      return () => window.removeEventListener('popstate', onPopState);
    }
    let disposed = false;
    const applyUpdate = async (update: PageUpdate) => {
      if (disposed || update.page !== active.current) return;
      if (update.error) {
        setError(update.error);
        return;
      }
      const request = ++generation.current;
      try {
        if (workspace) await ensureModuleWorker();
        const result = await loadPage(update.url!);
        if (disposed || request !== generation.current || active.current !== update.page) return;
        setPage(previous => {
          const canRefresh = previous && result.family && previous.family === result.family;
          return { Component: canRefresh ? previous.Component : result.Component, family: result.family, revision: canRefresh ? previous.revision : (previous?.revision ?? 0) + 1 };
        });
        setError(undefined);
      } catch (cause) {
        if (request === generation.current) setError(String(cause));
      }
    };
    let disconnect: () => void;
    if (workspace) {
      let refresh = 0;
      const refreshPages = () => {
        const current = ++refresh;
        void readSources().then(files => {
          if (!disposed && current === refresh) setPages(sourcePages(files));
        }).catch(error => {
          if (!disposed && current === refresh) setError(String(error));
        });
      };
      refreshPages();
      disconnect = subscribeLocal(event => {
        if (event.type === 'sources') refreshPages();
        else if (event.coreVersion === document.documentElement.dataset.coreVersion) {
          void readSources().then(async files => {
            const current = pageSnapshot(files, event.page);
            if (Object.hasOwn(current, event.page + '/index.tsx') && await revisionOf(current) === event.sourceRevision) await applyUpdate(event);
          }).catch(console.error);
        }
      });
    } else disconnect = connectHMR(applyUpdate, '/__hmr', registry => {
      if (!disposed) setPages(registry);
    });
    const onOnline = () => {
      if (workspace && active.current) void loadLocalPage(active.current).catch(error => setError(String(error)));
    };
    window.addEventListener('online', onOnline);
    return () => {
      disposed = true;
      setPages(undefined);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('popstate', onPopState);
      disconnect();
    };
  }, [workspace, connected]);

  useEffect(() => {
    const request = ++generation.current;
    setPage(undefined);
    setError(undefined);
    if (!pageName) return;
    if (connected === false && staticHome) {
      loadPage(staticHome).then(result => {
        if (request === generation.current) setPage({ ...result, revision: 0 });
      }).catch(cause => {
        if (request === generation.current) setError(String(cause));
      });
      return;
    }
    const getRevision = workspace ? loadLocalPage(pageName) : fetch('/__page/' + pageName).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      return result;
    });
    getRevision.then(async result => {
      if (request !== generation.current || active.current !== pageName) return;
      if (result.error) setError(result.error);
      if (!result.url) throw new Error(result.error ?? 'Waiting for compilation');
      return loadPage(result.url);
    })
      .then(result => {
        if (result && request === generation.current && active.current === pageName) setPage({ Component: result.Component, family: result.family, revision: 0 });
      })
      .catch(cause => {
        if (request === generation.current) setError(String(cause));
      });
  }, [pageName, workspace, connected, staticHome]);

  return <>
    {connected === false && pageName && <aside role="status" style={{padding: '8px 16px', background: '#fff3cd', color: '#614600', textAlign: 'center'}}>
      No backend connection. Showing the published page. Live edits are unavailable.
    </aside>}
    <main>{pageName && page ? <page.Component key={page.revision} /> : pageName !== null ? <p>Loading page…</p> : <p>Page not found</p>}</main>
    {pageName && registry?.some(page => page.route === path) && <ChatOverlay />}
    {error && <pre role="alert" style={{ position: 'fixed', inset: 'auto 0 0', margin: 0, padding: 20, color: '#fff', background: '#901d25', whiteSpace: 'pre-wrap' }}>{error}</pre>}
  </>;
}
