import type { Settings } from '../../shared/agent/protocol';
const scope = typeof document !== 'undefined' && document.documentElement.dataset.storageScope;
export const store = scope ? 'wisp.chat.connection.' + scope : 'wisp.chat.connection';
export const initial: Settings = { url: 'https://api.openai.com/v1', model: '' };
export function loadConnection(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  try {
    storage ??= window.localStorage;
    const raw = storage.getItem(store);
    if (!raw) return { settings: initial, legacy: false };
    const saved = JSON.parse(raw);
    const settings = {
      url: typeof saved.url === 'string' ? saved.url : initial.url,
      model: typeof saved.model === 'string' ? saved.model : '',
    };
    const legacy = !!saved.key;
    if (Object.hasOwn(saved, 'key')) storage.setItem(store, JSON.stringify(settings));
    return { settings, legacy };
  } catch {
    try {
      storage?.removeItem(store);
    } catch {
      /* Storage access is blocked. */
    }
    return { settings: initial, legacy: false };
  }
}
