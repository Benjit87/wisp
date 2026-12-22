import type { PageRoute } from '../core/routes';
import { bootstrapBrowserSources } from '../editor/workspace';
import Refresh from 'react-refresh/runtime';
import type { ComponentType } from 'react';

export interface PageUpdate {
  page: string;
  url?: string;
  error?: string;
}

export async function loadPage(url: string) {
  const module = await import(url);
  const Component = module.default as ComponentType;
  if (!Refresh.isLikelyComponentType(Component)) throw new Error('Page entry must export a React component');
  const family = Refresh.getFamilyByType(Component);
  Refresh.performReactRefresh();
  return { Component, family };
}

export function connectHMR(onUpdate: (update: PageUpdate) => Promise<void>, endpoint = '/__hmr', onRegistry: (pages: PageRoute[]) => void = () => {}) {
  let socket: WebSocket;
  let closed = false;
  let retry: ReturnType<typeof setTimeout>;
  let queue = Promise.resolve();
  const connect = () => {
    socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${endpoint}`);
    socket.onmessage = message => {
      const update = JSON.parse(message.data);
      if (update.type === 'page-registry') {
        onRegistry(update.pages);
        if (update.needsSnapshot && endpoint === '/__workspace-hmr') {
          const current = socket;
          void bootstrapBrowserSources().then(files => {
            if (current.readyState === WebSocket.OPEN && !closed) current.send(JSON.stringify({type:'bootstrap', revision: 0, files}));
          }).catch(console.error);
        }
        return;
      }
      if (!update.page) return;
      queue = queue.then(() => onUpdate(update)).catch(console.error);
    };
    socket.onclose = () => {
      if (!closed) retry = setTimeout(async () => {
        if (endpoint === '/__workspace-hmr') {
          try { await fetch('/__pages'); } catch { /* retry even if the server is unavailable */ }
        }
        if (!closed) connect();
      }, 500);
    };
  };
  connect();
  return () => {
    closed = true;
    clearTimeout(retry);
    socket.close();
  };
}
