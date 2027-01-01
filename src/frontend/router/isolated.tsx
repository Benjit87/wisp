import React, { useEffect, useRef, useState } from 'react';
import { PageMenu } from '../agent/overlay';
import { contextHeaders, eventsForWorkspace } from '../context';

type Bundle = { url: string; error?: string; modules: Record<string, string> };

// Keep authenticated module requests in the shell. Only public runtime modules
// are fetched by the opaque frame. Private modules never need CORS exceptions.
function frameDocument(bundle: Bundle) {
  const imports: Record<string, string> = { 'wisp/__shared/': location.origin + '/__shared/' };
  for (const [url, code] of Object.entries(bundle.modules))
    imports['wisp' + url] = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(code);
  const encode = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c');
  return `<!doctype html><html data-frame="true" data-storage-scope="isolated"><head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' data: ${location.origin}/core.js ${location.origin}/__shared/; style-src 'unsafe-inline'; img-src https: data: blob:; font-src data:; base-uri 'none'; form-action 'none'">
    <style>body{margin:0}</style>
    <script type="importmap">${encode({ imports })}</script></head><body><div id="root"></div>
    <script type="module">
      const channel = new MessageChannel();
      parent.postMessage('wisp:ready',${encode(location.origin)},[channel.port2]);
      document.addEventListener('click',event=>{
        const link = event.target.closest?.('a[href]');
        if (!link || event.defaultPrevented) return;
        const url=new URL(link.href);
        if(url.origin===${encode(location.origin)} && (url.pathname==='/' || url.pathname.startsWith('/page/'))){
          event.preventDefault();
          channel.port1.postMessage({action:'navigate',path:url.pathname});
        }
      });
      try {
        // Older saved Home modules use localStorage synchronously. Keep their
        // fallback inside this opaque document and discard it on navigation.
        const values=new Map();
        Object.defineProperty(window,'localStorage',{value:{
          get length(){return values.size},
          key:i=>Array.from(values.keys())[i]??null,
          getItem:key=>values.get(String(key))??null,
          setItem(key,value){values.set(String(key),String(value))},
          removeItem(key){values.delete(String(key))},
          clear(){values.clear()}
        }});
        const core=await import(${encode(location.origin + '/core.js?v=' + document.documentElement.dataset.coreVersion)});
        await core.renderIsolated(await import(${encode('wisp' + bundle.url)}));
      } catch(error) {document.getElementById('root').textContent=String(error)}
    </script></body></html>`;
}

export function IsolatedPage() {
  const frame = useRef<HTMLIFrameElement>(null);
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let generation = 0;
    let port: MessagePort | undefined;
    let currentSource = '';
    const controller = new AbortController();
    const options = { headers: contextHeaders, signal: controller.signal };
    async function load() {
      const n = ++generation;
      try {
        const response = await fetch('/__bundle', options);
        const bundle = await response.json();
        if (n !== generation) return;
        if (!response.ok || !bundle.url) throw Error(bundle.error || 'Page unavailable');
        const nextSource = frameDocument(bundle);
        if (nextSource !== currentSource) {
          port?.close();
          port = undefined;
          currentSource = nextSource;
          setSource(nextSource);
        }
        setError(bundle.error || '');
      } catch (e) {
        if (n === generation) setError(String(e));
      }
    }
    function connect(event: MessageEvent) {
      if (
        port ||
        event.source !== frame.current?.contentWindow ||
        event.origin !== 'null' ||
        event.data !== 'wisp:ready' ||
        !event.ports[0]
      )
        return;
      port = event.ports[0];
      port.onmessage = ({ data }) => {
        if (
          data?.action === 'navigate' &&
          typeof data.path === 'string' &&
          (data.path === '/' || /^\/page\/[a-z0-9-]+$/.test(data.path))
        ) {
          location.assign(data.path);
        }
      };
    }
    window.addEventListener('message', connect);
    const stream = eventsForWorkspace();
    stream.onmessage = (event) => {
      const update = JSON.parse(event.data);
      if (update.page) void load();
      if (update.type === 'page-registry' && location.pathname.startsWith('/page/')) {
        const page = update.pages.find(
          (item: { id: string }) => item.id === document.documentElement.dataset.page,
        );
        if (page && page.name !== document.documentElement.dataset.slug) {
          document.documentElement.dataset.slug = page.name;
          history.replaceState(null, '', '/page/' + page.name);
        }
      }
    };
    void load();
    return () => {
      generation++;
      controller.abort();
      stream.close();
      port?.close();
      window.removeEventListener('message', connect);
    };
  }, []);
  return (
    <>
      {source && (
        <iframe
          title="Page"
          ref={frame}
          sandbox="allow-scripts"
          srcDoc={source}
          style={{ position: 'fixed', inset: 0, border: 0, width: '100%', height: '100%' }}
        />
      )}
      {error && (
        <pre role="alert" style={{ position: 'fixed', bottom: 50, background: 'white', color: 'maroon' }}>
          {error}
        </pre>
      )}
      {!location.pathname.startsWith('/workspace-preview') && <PageMenu />}
    </>
  );
}
