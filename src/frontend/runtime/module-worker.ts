import { openDatabase, resultOf } from './local-storage';
import { HOME_PAGE } from '../../shared/page-source';

type FetchEvent = Event & { request: Request; respondWith(response: Promise<Response>): void };
type ExtendableEvent = Event & { waitUntil(promise: Promise<unknown>): void };
const worker = globalThis as typeof globalThis & { skipWaiting(): Promise<void>; clients: {claim(): Promise<void>} };

worker.addEventListener('install', event => (event as ExtendableEvent).waitUntil(worker.skipWaiting()));
worker.addEventListener('activate', event => (event as ExtendableEvent).waitUntil(worker.clients.claim()));
worker.addEventListener('fetch', event => {
  const request = (event as FetchEvent).request;
  const url = new URL(request.url);
  if (url.origin !== location.origin || !url.pathname.startsWith('/__local-modules/')) return;
  (event as FetchEvent).respondWith((async () => {
    const database = await openDatabase();
    try {
      if (!url.pathname.startsWith('/__local-modules/' + HOME_PAGE + '/')) {
        return new Response('Unknown local module', {status:404});
      }
      const code = await resultOf(database.transaction('modules').objectStore('modules').get(url.pathname + url.search));
      return typeof code === 'string'
        ? new Response(code, {headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'}})
        : new Response('Unknown local module', {status:404});
    } finally { database.close(); }
  })());
});
