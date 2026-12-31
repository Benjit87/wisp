import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { services } from '../services';
import { variables, wispTokens } from '../../shared/design';
import { useWispDark } from '../design/provider';
import styles from './overlay.css';

export function PageMenu() {
  const [root, setRoot] = useState<ShadowRoot>();
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current!;
    setRoot(node.shadowRoot ?? node.attachShadow({ mode: 'open' }));
  }, []);
  return <div ref={host}>{root && createPortal(<MenuControls root={root} />, root)}</div>;
}

function MenuControls({ root }: { root: ShadowRoot }) {
  const [expanded, expand] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!document.documentElement.dataset.page) return;
    try {
      if (sessionStorage.getItem('wisp.openChat') === location.pathname) setOpen(true);
      sessionStorage.removeItem('wisp.openChat');
    } catch {
      /* The menu still opens manually when browser storage is disabled. */
    }
  }, []);
  const handle = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const hovered = useRef(false);
  const cancel = () => window.clearTimeout(timer.current);
  useEffect(() => cancel, []);
  const { editor } = services.routes;
  const backoffice =
    document.documentElement.dataset.sourceMode === 'database' ? services.routes.backoffice : undefined;
  const dark = useWispDark();
  function collapseLater() {
    cancel();
    timer.current = window.setTimeout(() => {
      if (!hovered.current && !bar.current?.contains(root.activeElement)) expand(false);
    }, 250);
  }
  useEffect(() => {
    function outside(event: PointerEvent) {
      if (bar.current && !event.composedPath().includes(bar.current)) expand(false);
    }
    function escape(event: KeyboardEvent) {
      if (expanded && event.key === 'Escape') {
        expand(false);
        requestAnimationFrame(() => handle.current?.focus());
      }
    }
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape);
    };
  }, [expanded]);
  function minimize() {
    setOpen(false);
    (expanded ? toggle : handle).current?.focus();
  }
  return (
    <div style={variables(wispTokens(dark), '--wisp-') as React.CSSProperties}>
      <style>{styles}</style>
      <nav
        ref={bar}
        aria-label="Page tools"
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') {
            hovered.current = true;
            cancel();
            expand(true);
          }
        }}
        onPointerLeave={() => {
          hovered.current = false;
          collapseLater();
        }}
        onBlur={collapseLater}
        onFocus={cancel}
      >
        <button
          ref={handle}
          hidden={expanded}
          aria-expanded={expanded}
          aria-label={open ? 'Page tools, chat open' : 'Open page tools'}
          onClick={() => {
            expand(true);
            requestAnimationFrame(() => bar.current?.querySelector('a')?.focus());
          }}
        >
          <img src="/favicon.svg" width="26" height="26" alt="" />
          {open && <i />}
        </button>
        {expanded && (
          <>
            {backoffice && (
              <a href={backoffice} target="_blank" rel="noopener">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />
                </svg>
                Backoffice
              </a>
            )}
            <a
              href={
                editor +
                (document.documentElement.dataset.page
                  ? '?page=' + document.documentElement.dataset.page
                  : '')
              }
              target="_blank"
              rel="noopener"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M7 6l-5 6 5 6M17 6l5 6-5 6M14 3l-4 18" />
              </svg>
              Editor
            </a>
            <button ref={toggle} aria-pressed={open} onClick={() => setOpen(!open)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 4h16v13H9l-5 4zM8 9h8M8 13h4" />
              </svg>
              Chat
            </button>
          </>
        )}
      </nav>
      <ChatOverlay open={open} minimize={minimize} />
    </div>
  );
}

export function ChatOverlay({ open, minimize }: { open: boolean; minimize: () => void }) {
  const [started, start] = useState(false);
  const panel = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (
        event.origin === location.origin &&
        panel.current &&
        event.source === panel.current.contentWindow &&
        event.data === 'wisp:minimize-chat'
      )
        minimize();
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [minimize]);
  function focus() {
    if (open) panel.current?.contentWindow?.postMessage('wisp:focus-chat', location.origin);
  }
  useEffect(() => {
    if (open) {
      start(true);
      focus();
    }
  }, [open]);
  return started ? (
    <iframe
      title="Wisp chat"
      ref={panel}
      onLoad={focus}
      hidden={!open}
      src={
        services.routes.chat +
        '?overlay' +
        (document.documentElement.dataset.page ? '&page=' + document.documentElement.dataset.page : '')
      }
    />
  ) : null;
}
