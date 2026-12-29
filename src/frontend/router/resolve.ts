import type { PageRoute } from '../../shared/pages/registry';
import { HOME_PAGE } from '../../shared/pages/page';

// An unloaded registry is distinct from a loaded registry with no matching page.
export function resolvePageRoute(path: string, pages: PageRoute[] | undefined, home = '/') {
  const preview = '/workspace-preview';
  const route = path === preview ? '/' : path.startsWith(preview + '/') ? path.slice(preview.length) : path;
  if (route !== home) return null;
  if (!pages) return undefined;
  return pages.find((page) => page.name === HOME_PAGE)?.name ?? null;
}
