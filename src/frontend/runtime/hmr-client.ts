import type { Layers } from '../../shared/design';
import type { PageRoute } from '../../shared/pages/registry';
import Refresh from 'react-refresh/runtime';
import type { ComponentType } from 'react';

export interface PageUpdate {
  page: string;
  url?: string;
  error?: string;
  unavailable?: boolean;
}

export async function loadPage(url: string) {
  const module = await import(url);
  const Component = module.default as ComponentType;
  if (!Refresh.isLikelyComponentType(Component)) throw new Error('Page entry must export a React component');
  const family = Refresh.getFamilyByType(Component);
  Refresh.performReactRefresh();
  return { Component, family, layers: (module.__wispTheme ?? {}) as Layers };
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
        return;
      }
      if (!update.page) return;
      queue = queue.then(() => onUpdate(update)).catch(console.error);
    };
    socket.onclose = () => {
      if (!closed) retry = setTimeout(connect, 500);
    };
  };
  connect();
  return () => {
    closed = true;
    clearTimeout(retry);
    socket.close();
  };
}
