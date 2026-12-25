import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import 'highlight.js/styles/github-dark.css';
import './chat.css';
import { post, run, type Item } from './session';
import type { Message, Mode, Model, Settings } from './protocol';

const store = 'wisp.chat.connection';
const initial: Settings = { url: 'https://api.openai.com/v1', key: '', model: '' };
function load(): Settings {
  try {
    return JSON.parse(localStorage.getItem(store) || 'null') ?? initial;
  } catch {
    return initial;
  }
}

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
  useEffect(() => {
    list([]);
    notify('');
    if (!draft.url || !draft.key) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        notify('Finding models…');
        const response = await post(draft, {}, controller.signal, '/__agent/models');
        const rows: Model[] = await response.json();
        if (!controller.signal.aborted) {
          list(rows);
          notify(rows.length ? rows.length + ' models found' : 'Enter a model ID manually.');
        }
      } catch {
        if (!controller.signal.aborted) notify('Discovery unavailable. Enter a model ID manually.');
      }
    }, 600);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draft.url, draft.key]);
  return (
    <dialog ref={dialog} onCancel={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(draft, models);
        }}
      >
        <div className="row">
          <h2>Model connection</h2>
          <button type="button" onClick={close} aria-label="Close">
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
            onChange={(e) => set({ ...draft, url: e.target.value.trim(), key: '', model: '' })}
          />
        </label>
        <label>
          API key
          <input
            type="password"
            required
            autoComplete="off"
            placeholder="Enter your key"
            value={draft.key}
            onChange={(e) => set({ ...draft, key: e.target.value.trim() })}
          />
        </label>
        <p>
          Wisp sends your key through its backend to this provider for model discovery and chat. Saving stores it
          in this browser where same-origin scripts, including Home, can read it.
        </p>
        <label>
          Model ID
          <input
            required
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
          <button type="button" onClick={() => save(initial, [])}>
            Clear settings
          </button>
          <button className="primary">Save connection</button>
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
  const [settings, configure] = useState(load);
  const [open, toggle] = useState(false);
  const [mode, select] = useState<Mode>('Build');
  const [items, set] = useState<Item[]>([]);
  const [prompt, type] = useState('');
  const [status, show] = useState('');
  const [usage, total] = useState({ input: 0, output: 0, cost: 0 });
  const history = useRef<Message[]>([]);
  const controller = useRef<AbortController | null>(null);
  const model = useRef<Model | undefined>(undefined);
  const field = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLElement>(null);
  const busy = !!status;
  const add = (item: Item) => set((prev) => [...prev, item]);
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
    if (!settings.key || model.current) return;
    const cancel = new AbortController();
    post(settings, {}, cancel.signal, '/__agent/models')
      .then((r) => r.json())
      .then((rows: Model[]) => {
        if (!cancel.signal.aborted) model.current = rows.find((m) => m.id === settings.model);
      })
      .catch(() => {});
    return () => cancel.abort();
  }, [settings]);
  async function send() {
    if (controller.current || !prompt.trim()) return;
    if (!settings.key || !settings.model) return toggle(true);
    const active = (controller.current = new AbortController());
    const text = prompt.trim();
    type('');
    add({ kind: 'user', text });
    show('Reading Home');
    try {
      await run(history.current, text, mode, settings, model.current?.limit, active.signal, {
        add,
        status: show,
        update: (text) => set((prev) => [...prev.slice(0, -1), { kind: 'assistant', text }]),
        usage: ({ input, output }) =>
          total((prev) => ({
            input: prev.input + (input ?? NaN),
            output: prev.output + (output ?? NaN),
            cost:
              prev.cost +
              (input ?? NaN) * (model.current?.input ?? NaN) +
              (output ?? NaN) * (model.current?.output ?? NaN),
          })),
      });
    } catch (error) {
      add({ kind: 'notice', text: active.signal.aborted ? 'Stopped. Completed edits are saved.' : String(error) });
      if (!active.signal.aborted) type((current) => current || text);
    } finally {
      controller.current = null;
      show('');
      field.current?.focus();
    }
  }
  return (
    <>
      <header>
        <div className="brand">
          <img src="/favicon.svg" alt="" />
          Wisp <span>/</span> Chat
        </div>
        <button className="model" disabled={busy} onClick={() => toggle(true)}>
          {settings.model || 'Connect model'} ⌄
        </button>
      </header>
      <main ref={thread}>
        {!items.length ? (
          <section className="welcome">
            <img src="/favicon.svg" alt="" />
            <h1>What shall we build?</h1>
            <p>Work on your Home page with Wisp.</p>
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
            <span>{mode === 'Build' ? 'Auto-apply · home/' : 'Read only · home/'}</span>
            <button
              className="primary send"
              disabled={!busy && !prompt.trim()}
              aria-label={busy ? 'Stop' : 'Send'}
              onClick={() => (busy ? controller.current?.abort() : void send())}
            >
              {busy ? '■' : '↑'}
            </button>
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
            if (s.key) localStorage.setItem(store, JSON.stringify(s));
            else localStorage.removeItem(store);
            model.current = rows.find((m) => m.id === s.model);
            configure(s);
            toggle(false);
          }}
        />
      )}
    </>
  );
}
createRoot(document.getElementById('chat')!).render(<Chat />);
