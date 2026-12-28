import React, { useEffect, useRef, useState } from 'react';
import styles from './overlay.css';

export function ChatOverlay() {
  const [state, setState] = useState<'initial' | 'open' | 'minimized'>('initial');
  const launcher = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const minimize = (event: MessageEvent) => {
      if (event.origin === location.origin && panel.current &&
          event.source === panel.current.contentWindow && event.data === 'wisp:minimize-chat') {
        setState('minimized');
      }
    };
    window.addEventListener('message', minimize);
    return () => window.removeEventListener('message', minimize);
  }, []);

  useEffect(() => {
    if (state === 'minimized') launcher.current?.focus();
    if (state === 'open') panel.current?.contentWindow?.postMessage('wisp:focus-chat', location.origin);
  }, [state]);

  return (
    <>
      <style>{styles}</style>
      {state !== 'open' && (
        <button
          ref={launcher}
          className="wisp-chat-tab"
          type="button"
          aria-label="Open chat"
          onClick={() => setState('open')}
        >
          <svg aria-hidden="true" width="14" height="18" viewBox="0 0 14 18" fill="none">
            <path d="M10 4 5 9l5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
      {/* Keep the browsing context alive while minimized, including any running tools. */}
      {state !== 'initial' && (
        <iframe
          ref={panel}
          className="wisp-chat-panel"
          title="Wisp chat"
          src="/chat?overlay"
          hidden={state !== 'open'}
        />
      )}
    </>
  );
}
