import { type Mode } from '../../shared/design';

const preference = 'wisp.appearance';
const sandbox = document.documentElement.dataset.sourceMode === 'indexeddb';
const media = matchMedia('(prefers-color-scheme: dark)');
export const systemDark = () => media.matches;
export function appearance(): Mode {
  if (!sandbox) {
    try {
      const saved = localStorage.getItem(preference);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      /* Restricted storage follows the system. */
    }
  }
  return 'system';
}

export function chooseAppearance(value: Mode) {
  try {
    localStorage.setItem(preference, value);
  } catch {
    return;
  }
  window.dispatchEvent(new Event('wisp:appearance'));
}

export function observe(listener: () => void) {
  const events = ['storage', 'wisp:appearance', 'pageshow'];
  for (const event of events) window.addEventListener(event, listener);
  media.addEventListener('change', listener);
  return () => {
    for (const event of events) window.removeEventListener(event, listener);
    media.removeEventListener('change', listener);
  };
}

export const appDark = () => (appearance() === 'system' ? systemDark() : appearance() === 'dark');
export function styleChrome(update?: (dark: boolean) => void) {
  const apply = () => {
    const dark = appDark();
    document.documentElement.toggleAttribute('data-dark',dark);
    update?.(dark);
  };
  apply();
  return observe(apply);
}
