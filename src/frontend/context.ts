// Pin long-lived documents to the session and workspace that served them.
const context = typeof document === 'undefined' ? undefined : document.documentElement.dataset.context;
export const contextHeaders: Record<string, string> = context ? { 'X-Wisp-Context': context } : {};
export function eventsForWorkspace() {
  const stream = new EventSource('/__events?context=' + encodeURIComponent(context ?? ''));
  stream.addEventListener('expired', () => {
    stream.close();
    location.replace('/');
  });
  return stream;
}

if (context) {
  const check = async () => {
    try {
      const result = await fetch('/__context', { headers: contextHeaders });
      if ([401, 403, 409].includes(result.status)) {
        document.body.replaceChildren();
        location.replace('/');
      }
    } catch {
      /* retry after reconnect */
    }
  };
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
    else void check();
  });
  window.addEventListener('online', () => void check());
  setInterval(check, 15000);
}
