import { PageProvider } from '../design/provider';
import type { Layers } from '../../shared/design';
import React, { useEffect, useRef, useState } from 'react';
import { PageMenu } from '../agent/overlay';
import { loadPage, type PageUpdate } from '../runtime/hmr-client';

import { resolvePageRoute } from './resolve';
import type { PageRoute } from '../../shared/pages/registry';
import { services } from '../services';

type PageComponent = React.ComponentType;

export function App() {
  const staticHome = document.documentElement.dataset.staticHome;
  const [offline, setOffline] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const pendingRetry = useRef(false);
  const [pages, setPages] = useState<PageRoute[]>();
  const [path, setPath] = useState(location.pathname);
  const [page, setPage] = useState<{ Component: PageComponent; family: unknown; layers: Layers; revision: number }>();
  const [error, setError] = useState<string>();
  const routes = services.routes;
  const pageName = resolvePageRoute(path, pages, routes.home);
  const active = useRef(pageName);
  active.current = pageName;
  const generation = useRef(0);

  const load = React.useCallback(async (name: string, update?: PageUpdate) => {
    const request = ++generation.current;
    const current = () => request === generation.current && active.current === name;
    try {
      const revision = update ?? await services.load(name);
      if (!current()) return;
      const fallback = revision.unavailable && staticHome;
      const url = fallback || revision.url;
      if (!url) {
        if (revision.error) {
          setOffline(false);
          setError(revision.error);
        }
        return;
      }
      if (update && !fallback) await services.prepare?.();
      if (!current()) return;
      const result = await loadPage(url);
      if (!current()) return;
      setPage(previous => {
        const canRefresh = previous && result.family && previous.family === result.family;
        const layers = !fallback && result.layers.errors && previous
          ? {...previous.layers, errors:result.layers.errors} : result.layers;
        return { layers, Component: canRefresh ? previous.Component : result.Component,
          family: result.family, revision: canRefresh ? previous.revision : (previous?.revision ?? 0) + 1 };
      });
      setOffline(Boolean(fallback));
      setError(fallback ? undefined : revision.error);
    } catch (cause) {
      if (current()) setError(String(cause));
    } finally {
      if (current()) {
        pendingRetry.current = false;
        setRetrying(false);
      }
    }
  }, [staticHome]);

  useEffect(() => {
    const onPopState = () => setPath(location.pathname);
    window.addEventListener('popstate', onPopState);
    let disposed = false;
    const disconnect = services.subscribe(async update => {
      if (!disposed && update.page === active.current) await load(update.page, update);
    }, setPages, setError);
    return () => {
      disposed = true;
      window.removeEventListener('popstate', onPopState);
      disconnect();
    };
  }, [load]);

  useEffect(() => {
    setPage(undefined);
    setError(undefined);
    setOffline(false);
    pendingRetry.current = false;
    setRetrying(false);
    if (pageName) void load(pageName);
    return () => { generation.current++; };
  }, [pageName, load]);

  function retry() {
    if (!pageName || pendingRetry.current) return;
    pendingRetry.current = true;
    setRetrying(true);
    void load(pageName);
  }

  return <>
    {offline && pageName && <aside role="status" style={{padding: '8px 16px', background: '#fff3cd', color: '#614600', textAlign: 'center'}}>
      No backend connection. Showing the published page. Live edits are unavailable.{' '}
      <button type="button" disabled={retrying} onClick={retry}>{retrying ? 'Retrying…' : 'Retry'}</button>
    </aside>}
    <main>{pageName && page ? <PageProvider layers={page.layers}><page.Component key={page.revision} /></PageProvider> : pageName !== null ? <p>Loading page…</p> : <p>Page not found</p>}</main>
    {pageName && !path.startsWith('/workspace-preview') && <PageMenu />}
    {page?.layers.errors && <pre role="alert" style={{position:'fixed',top:0,left:0,right:0,padding:12,background:'#902034',color:'white',whiteSpace:'pre-wrap'}}>{page.layers.errors.join('\n')}</pre>}
    {error && <pre role="alert" style={{ position: 'fixed', inset: 'auto 0 0', margin: 0, padding: 20, color: '#fff', background: '#901d25', whiteSpace: 'pre-wrap' }}>{error}</pre>}
  </>;
}
