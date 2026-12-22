import React, { useEffect, useRef, useState } from 'react';
import { connectHMR, loadPage, type PageUpdate } from '../hmr/client';

const routes = {
  '/': 'home',
  '/settings': 'settings',
} as const;

type PageComponent = React.ComponentType;

export function App() {
  const [path, setPath] = useState(location.pathname);
  const [page, setPage] = useState<{ Component: PageComponent; family: unknown; revision: number }>();
  const [error, setError] = useState<string>();
  const workspace = document.documentElement.dataset.sourceMode === 'indexeddb';
  const route = path.startsWith('/workspace-preview') ? path.slice('/workspace-preview'.length) || '/' : path;
  const pageName = routes[route as keyof typeof routes];
  const active = useRef(pageName);
  active.current = pageName;
  const generation = useRef(0);

  useEffect(() => {
    const onPopState = () => setPath(location.pathname);
    window.addEventListener('popstate', onPopState);
    const disconnect = connectHMR(async (update: PageUpdate) => {
      if (update.page !== active.current) return;
      if (update.error) {
        setError(update.error);
        return;
      }
      const request = ++generation.current;
      try {
        const result = await loadPage(update.url!);
        if (request !== generation.current) return;
        setPage(previous => {
          const canRefresh = previous && result.family && previous.family === result.family;
          return { Component: canRefresh ? previous.Component : result.Component, family: result.family, revision: canRefresh ? previous.revision : (previous?.revision ?? 0) + 1 };
        });
        setError(undefined);
      } catch (cause) {
        if (request === generation.current) setError(String(cause));
      }
    }, workspace ? '/__workspace-hmr' : '/__hmr');
    return () => {
      window.removeEventListener('popstate', onPopState);
      disconnect();
    };
  }, [workspace]);

  useEffect(() => {
    const request = ++generation.current;
    setPage(undefined);
    setError(undefined);
    if (!pageName) return;
    fetch((workspace ? '/__workspace-page/' : '/__page/') + pageName)
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        if (result.error && request === generation.current) setError(result.error);
        return loadPage(result.url);
      })
      .then(result => {
        if (request === generation.current) setPage({ Component: result.Component, family: result.family, revision: 0 });
      })
      .catch(cause => {
        if (request === generation.current) setError(String(cause));
      });
  }, [pageName, workspace]);

  const navigate = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    history.pushState({}, '', event.currentTarget.pathname);
    setPath(location.pathname);
  };

  return <>
    <nav>
      <a href={workspace ? "/workspace-preview/" : "/"} onClick={navigate}>Home</a>{' | '}
      <a href={workspace ? "/workspace-preview/settings" : "/settings"} onClick={navigate}>Settings</a>
    </nav>
    <main>{page ? <page.Component key={page.revision} /> : pageName ? <p>Loading page…</p> : <p>Page not found</p>}</main>
    {error && <pre role="alert" style={{ position: 'fixed', inset: 'auto 0 0', margin: 0, padding: 20, color: '#fff', background: '#901d25', whiteSpace: 'pre-wrap' }}>{error}</pre>}
  </>;
}
