import { PageProvider } from '../design/provider';
import type { Layers } from '../../shared/design';
import React, { useEffect, useRef, useState } from 'react';
import { PageMenu } from '../agent/overlay';
import { loadPage, type PageUpdate } from '../runtime/hmr-client';

import { HOME_PAGE } from '../../shared/pages/page';
import { resolvePageRoute } from './resolve';
import type { PageRoute } from '../../shared/pages/registry';
import { services } from '../services';

type PageComponent = React.ComponentType;

export function App() {
  const staticHome = document.documentElement.dataset.staticHome;
  const [connected, setConnected] = useState<boolean | undefined>(staticHome ? undefined : true);
  const [pages, setPages] = useState<PageRoute[]>();
  const [path, setPath] = useState(location.pathname);
  const [page, setPage] = useState<{ Component: PageComponent; family: unknown; layers: Layers; revision: number }>();
  const [error, setError] = useState<string>();
  const routes = services.routes;
  const registry = connected === false ? [{ name: HOME_PAGE }] : pages;
  const pageName = resolvePageRoute(path, registry, routes.home);

  useEffect(() => services.monitor?.(setConnected), []);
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
        generation.current++;
        setError(update.error);
        return;
      }
      const request = ++generation.current;
      try {
        await services.prepare?.();
        const result = await loadPage(update.url!);
        if (disposed || request !== generation.current || active.current !== update.page) return;
        setPage(previous => {
          const canRefresh = previous && result.family && previous.family === result.family;
          const layers = result.layers.errors && previous ? {...previous.layers, errors:result.layers.errors} : result.layers;
          return { layers, Component: canRefresh ? previous.Component : result.Component, family: result.family, revision: canRefresh ? previous.revision : (previous?.revision ?? 0) + 1 };
        });
        setError(undefined);
      } catch (cause) {
        if (request === generation.current) setError(String(cause));
      }
    };
    const disconnect = services.subscribe(applyUpdate, setPages, setError);
    const onOnline = () => {
      if (active.current) void services.load(active.current).catch(error => setError(String(error)));
    };
    window.addEventListener('online', onOnline);
    return () => {
      disposed = true;
      setPages(undefined);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('popstate', onPopState);
      disconnect();
    };
  }, [connected]);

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
    const getRevision = services.load(pageName);
    getRevision.then(async result => {
      if (request !== generation.current || active.current !== pageName) return;
      if (result.error) setError(result.error);
      if (!result.url) throw new Error(result.error ?? 'Waiting for compilation');
      return loadPage(result.url);
    })
      .then(result => {
        if (result && request === generation.current && active.current === pageName) setPage({ ...result, revision: 0 });
      })
      .catch(cause => {
        if (request === generation.current) setError(String(cause));
      });
  }, [pageName, connected, staticHome]);

  return <>
    {connected === false && pageName && <aside role="status" style={{padding: '8px 16px', background: '#fff3cd', color: '#614600', textAlign: 'center'}}>
      No backend connection. Showing the published page. Live edits are unavailable.
    </aside>}
    <main>{pageName && page ? <PageProvider layers={page.layers}><page.Component key={page.revision} /></PageProvider> : pageName !== null ? <p>Loading page…</p> : <p>Page not found</p>}</main>
    {pageName && !path.startsWith('/workspace-preview') && <PageMenu />}
    {page?.layers.errors && <pre role="alert" style={{position:'fixed',top:0,left:0,right:0,padding:12,background:'#902034',color:'white',whiteSpace:'pre-wrap'}}>{page.layers.errors.join('\n')}</pre>}
    {error && <pre role="alert" style={{ position: 'fixed', inset: 'auto 0 0', margin: 0, padding: 20, color: '#fff', background: '#901d25', whiteSpace: 'pre-wrap' }}>{error}</pre>}
  </>;
}
