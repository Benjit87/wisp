import { contextHeaders } from '../context';
import { Button } from 'antd';
import { WispProvider } from '../design/provider';
import { styleChrome } from '../design/appearance';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import 'highlight.js/styles/github-dark.css';
import './chat.css';
import { credential, Reconnect, post, run, type Item } from './session';
import type { Mode, Model, Settings } from '../../shared/agent/protocol';

import { loadConnection, store, initial } from './settings';
styleChrome();
const overlay = window.parent !== window && new URLSearchParams(location.search).has('overlay');
const startup = loadConnection();

function Markdown({ text }: { text: string }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current!;
    el.innerHTML = DOMPurify.sanitize(marked.parse(text, { async: false }), {
      ALLOWED_TAGS: [
        'p',
        'br',
        'em',
        'strong',
        'ul',
        'li',
        'ol',
        'blockquote',
        'pre',
        'code',
        'hr',
        'h1',
        'h2',
        'h3',
        'h4',
        'table',
        'thead',
        'tbody',
        'tr',
        'th',
        'td',
        'del',
        'a',
      ],
      ALLOWED_ATTR: ['class', 'href'],
    });
    el.querySelectorAll('a').forEach((a) => {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    });
    el.querySelectorAll<HTMLElement>('pre code').forEach((code) => hljs.highlightElement(code));
  }, [text]);
  return <div ref={root} />;
}

function Connection({
  settings,
  save,
  close,
}: {
  settings: Settings;
  save: (s: Settings, models: Model[]) => void;
  close: () => void;
}) {
  const [draft, set] = useState(settings);
  const [models, list] = useState<Model[]>([]);
  const [notice, notify] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current!.showModal();
  }, []);
  const [connected, mark] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, refresh] = useState(0);
  const lookup = useRef<AbortController | null>(null);
  const keyField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    lookup.current = controller;
    const { signal } = controller;
    list([]);
    mark(false);
    notify('');
    const timer = setTimeout(async () => {
      let checking = true;
      try {
        const ok = await credential({ action: 'status', url: draft.url }, signal);
        if (signal.aborted) return;
        checking = false;
        mark(ok);
        if (!ok) {
          notify('Enter a key to connect.');
          return;
        }
        notify('Finding models…');
        const response = await post(draft, {}, signal, '/__agent/models');
        const rows: Model[] = await response.json();
        if (!signal.aborted) {
          list(rows);
          notify(rows.length ? rows.length + ' models found' : 'Enter a model ID manually.');
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof Reconnect) mark(false);
        notify(
          checking
            ? 'Cannot reach the chat backend. Close and reopen to retry.'
            : error instanceof Reconnect
              ? error.message
              : 'Check the endpoint or enter a model ID manually.',
        );
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draft.url, version]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const key = keyField.current!.value.trim();
    keyField.current!.value = '';
    if (!key) {
      if (connected && draft.model) save(draft, models);
      else notify(connected ? 'Choose or enter a model ID.' : 'Enter a key to connect.');
      return;
    }
    lookup.current?.abort();
    setBusy(true);
    try {
      if (!(await credential({ action: 'connect', url: draft.url, key }))) throw Error('Unable to connect.');
      refresh((n) => n + 1);
    } catch (error) {
      notify(String(error));
    } finally {
      setBusy(false);
    }
  }
  async function disconnect() {
    lookup.current?.abort();
    setBusy(true);
    keyField.current!.value = '';
    try {
      await credential({ action: 'disconnect' });
      save(initial, []);
    } catch {
      notify('The cookie may still be active. Retry Disconnect.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else close();
      }}
    >
      <form onSubmit={submit}>
        <div className="row">
          <h2>Model connection</h2>
          <button type="button" disabled={busy} onClick={close} aria-label="Close">
            ×
          </button>
        </div>
        <label>
          OpenAI-compatible base URL
          <input
            type="url"
            required
            pattern="https://.+"
            value={draft.url}
            disabled={busy}
            onChange={(e) => {
              mark(false);
              keyField.current!.value = '';
              set({ url: e.target.value.trim(), model: '' });
            }}
          />
        </label>
        <label>
          API key
          <input
            type="password"
            ref={keyField}
            disabled={busy}
            autoComplete="off"
            placeholder={connected ? 'Connected · enter a new key to replace' : 'Enter your key'}
          />
        </label>
        <p>
          Wisp saves your key in an encrypted HttpOnly session cookie for up to 24 hours. Home scripts can
          still make authenticated requests.
        </p>
        <label>
          Model ID
          <input
            disabled={busy}
            list="models"
            placeholder="Choose or type a model ID"
            value={draft.model}
            onChange={(e) => set({ ...draft, model: e.target.value.trim() })}
          />
        </label>
        <datalist id="models">
          {models.map((m) => (
            <option key={m.id} value={m.id} />
          ))}
        </datalist>
        <small role="status">{notice}</small>
        <div className="row">
          <button type="button" disabled={busy} onClick={disconnect}>
            Disconnect
          </button>
          <Button type="primary" htmlType="submit" disabled={busy}>
            {connected ? 'Save connection' : 'Connect'}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

const starters = [
  ['Build', 'Add a clock', 'Add a compact local clock to Home that updates every minute.'],
  ['Plan', 'Plan a redesign', 'Plan a responsive redesign of Home using the existing components.'],
  ['Ask', 'Explore the code', 'How does my Home page work? Walk me through the source.'],
] as const;
function Chat() {
  const [settings, configure] = useState(startup.settings);
  const [connected, mark] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, retry] = useState(0);
  const legacy = useRef(startup.legacy);
  const [open, toggle] = useState(false);
  const [mode, select] = useState<Mode>('Build');
  const [items, set] = useState<Item[]>([]);
  const [prompt, type] = useState('');
  const [status, show] = useState('');
  const [usage, total] = useState({ input: 0, output: 0, cost: 0 });
  const conversation = useRef<string | undefined>(undefined);
  const controller = useRef<AbortController | null>(null);
  const model = useRef<Model | undefined>(undefined);
  const field = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLElement>(null);
  const persistent = overlay && !!document.documentElement.dataset.page;
  const version = useRef(0);
  const [ready, setReady] = useState(!persistent);
  useEffect(() => {
    if (!persistent) return;
    const abort = new AbortController();
    void fetch('/__history', { headers: contextHeaders, signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) throw Error();
        const saved = await response.json();
        if (abort.signal.aborted) return;
        version.current = saved.version;
        conversation.current = saved.state;
        set(saved.items);
        setReady(true);
      })
      .catch(() => {
        if (!abort.signal.aborted)
          set([{ kind: 'notice', text: 'Unable to load history. Reload to retry.' }]);
      });
    return () => abort.abort();
  }, [persistent]);
  const busy = !!status || !ready;
  const add = (item: Item) => set((prev) => [...prev, item]);
  useEffect(() => {
    if (!overlay) return;
    const focus = (event: MessageEvent) => {
      if (
        event.origin === location.origin &&
        event.source === window.parent &&
        event.data === 'wisp:focus-chat'
      ) {
        field.current?.focus();
        if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
      }
    };
    window.addEventListener('message', focus);
    return () => window.removeEventListener('message', focus);
  }, []);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') controller.current?.abort();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, []);
  useEffect(() => {
    const el = thread.current!;
    el.scrollTop = el.scrollHeight;
  }, [items, status]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== store && event.key !== null) return;
      controller.current?.abort();
      model.current = undefined;
      mark(false);
      toggle(false);
      configure(loadConnection().settings);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  useEffect(() => {
    if (open) return;
    const cancel = new AbortController();
    const { signal } = cancel;
    let checking = true;
    credential({ action: 'status', url: settings.url }, signal)
      .then(async (ok) => {
        if (signal.aborted) return;
        checking = false;
        setUnavailable(false);
        mark(ok);
        if (!ok && legacy.current) {
          add({ kind: 'notice', text: 'Your old saved key was removed. Reconnect to continue.' });
          toggle(true);
        }
        legacy.current = false;
        if (!ok || !settings.model || model.current) return;
        const rows: Model[] = await (await post(settings, {}, signal, '/__agent/models')).json();
        if (!signal.aborted) model.current = rows.find((m) => m.id === settings.model);
      })
      .catch((error) => {
        if (signal.aborted) return;
        if (checking || error instanceof Reconnect) mark(false);
        if (checking) setUnavailable(true);
      });
    return () => cancel.abort();
  }, [settings, open, attempt]);
  async function send() {
    if (!ready || controller.current || !prompt.trim()) return;
    if (!connected || !settings.model) return toggle(true);
    const active = (controller.current = new AbortController());
    const text = prompt.trim();
    type('');
    const completed: Item[] = [...items, { kind: 'user', text }];
    add({ kind: 'user', text });
    show('Reading page');
    try {
      await run(conversation, text, mode, settings, model.current, active.signal, {
        add(item) {
          completed.push(item);
          add(item);
        },
        status: show,
        usage: ({ input, output, cost }) =>
          total({ input: input ?? NaN, output: output ?? NaN, cost: cost ?? NaN }),
      });
      if (persistent) {
        const response = await fetch('/__history', {
          method: 'POST',
          headers: contextHeaders,
          body: JSON.stringify({ items: completed, state: conversation.current, version: version.current }),
        });
        if (!response.ok) {
          setReady(false);
          add({ kind: 'notice', text: 'History could not be saved. Reload to get the latest conversation.' });
        } else version.current++;
      }
    } catch (error) {
      add({
        kind: 'notice',
        text: active.signal.aborted ? 'Stopped. Completed edits are saved.' : String(error),
      });
      if (!active.signal.aborted && error instanceof Reconnect) {
        mark(false);
        toggle(true);
      }
      if (!active.signal.aborted) type((current) => current || text);
    } finally {
      controller.current = null;
      show('');
      if (!overlay || document.hasFocus()) field.current?.focus();
    }
  }
  return (
    <>
      <header>
        <div className="brand">
          <img src="/favicon.svg" alt="" />
          Wisp <span>/</span> Chat
        </div>
        <Button className="model" disabled={busy} onClick={() => toggle(true)}>
          {(connected && settings.model) || 'Connect model'} ⌄
        </Button>
        {overlay && (
          <button
            type="button"
            className="minimize"
            aria-label="Minimize chat"
            onClick={() => window.parent.postMessage('wisp:minimize-chat', location.origin)}
          >
            −
          </button>
        )}
      </header>
      <main ref={thread}>
        {unavailable && (
          <div role="alert" className="notice">
            Cannot reach the chat backend. <button onClick={() => retry((n) => n + 1)}>Retry</button>
          </div>
        )}
        {!items.length ? (
          <section className="welcome">
            <img src="/favicon.svg" alt="" />
            <h1>What shall we build?</h1>
            <p>
              {connected
                ? 'Work on your Home page with Wisp.'
                : 'Connect your own provider and API key to start chatting.'}
            </p>
            <div className="starters">
              {starters.map(([name, title, value]) => (
                <button
                  key={name}
                  onClick={() => {
                    select(name);
                    type(value);
                    field.current?.focus();
                  }}
                >
                  <small>{name} ↗</small>
                  {title}
                </button>
              ))}
            </div>
          </section>
        ) : (
          <section className="feed">
            {items.map((item, i) =>
              item.kind === 'tool' ? (
                <details key={i}>
                  <summary>{item.title}</summary>
                  <pre>{item.text}</pre>
                </details>
              ) : (
                <article key={i} className={item.kind}>
                  {item.kind === 'assistant' ? <Markdown text={item.text} /> : item.text}
                </article>
              ),
            )}
            {busy && <p role="status">{status}…</p>}
          </section>
        )}
      </main>
      <footer>
        <div className="composer">
          <textarea
            autoFocus
            aria-label="Message Wisp"
            ref={field}
            rows={3}
            value={prompt}
            placeholder="Message Wisp…"
            onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="row">
            <select
              aria-label="Agent mode"
              disabled={busy}
              value={mode}
              onChange={(e) => select(e.target.value as Mode)}
            >
              {starters.map(([name]) => (
                <option key={name}>{name}</option>
              ))}
            </select>
            <span>{mode === 'Build' ? 'Auto-apply · workspace' : 'Read only · workspace'}</span>
            <Button
              type="primary"
              className="send"
              disabled={!busy && !prompt.trim()}
              aria-label={busy ? 'Stop' : 'Send'}
              onClick={() => (busy ? controller.current?.abort() : void send())}
            >
              {busy ? '■' : '↑'}
            </Button>
          </div>
        </div>
        <small>
          Temporary chat · {Number.isFinite(usage.input) ? usage.input : 'N/A'} in /{' '}
          {Number.isFinite(usage.output) ? usage.output : 'N/A'} out ·{' '}
          {Number.isFinite(usage.cost) ? '~$' + usage.cost.toFixed(4) : 'Cost unavailable'}
        </small>
      </footer>
      {open && (
        <Connection
          settings={settings}
          close={() => toggle(false)}
          save={(s, rows) => {
            try {
              if (s.model) localStorage.setItem(store, JSON.stringify({ url: s.url, model: s.model }));
              else localStorage.removeItem(store);
            } catch {
              add({
                kind: 'notice',
                text: 'Browser storage unavailable. Settings changed for this tab only.',
              });
            }
            model.current = rows.find((m) => m.id === s.model);
            mark(!!s.model);
            configure(s);
            toggle(false);
          }}
        />
      )}
    </>
  );
}
createRoot(document.getElementById('chat')!).render(
  <WispProvider>
    <Chat />
  </WispProvider>,
);
