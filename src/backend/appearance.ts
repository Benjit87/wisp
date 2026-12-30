import { variables, wispTokens } from '../shared/design';

// Apply the same palette as the React provider before loading application bundles.
function declarations(dark: boolean) {
  return Object.entries(variables(wispTokens(dark), '--wisp-'))
    .map(([key, value]) => key + ':' + value)
    .join(';');
}
export const appearanceHead = `<style>
:root{color-scheme:light;${declarations(false)}}
:root[data-dark]{color-scheme:dark;${declarations(true)}}
html{background:var(--wisp-colors-background)}
</style><script>
(() => {
  const root = document.documentElement;
  let mode;
  try {
    if (root.dataset.sourceMode !== 'indexeddb') mode = localStorage.getItem('wisp.appearance');
  } catch {}
  root.toggleAttribute('data-dark',mode === 'dark' || (mode !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches));
})();
</script>`;
