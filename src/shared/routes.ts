import { HOME_ENTRY, HOME_PAGE } from './page-source';

export interface PageRoute {
  name: string;
  route: string;
}

export function isPageName(name: string) {
  return name === HOME_PAGE;
}

export function discoverPageRoutes(files: string[]): PageRoute[] {
  return files.includes(HOME_ENTRY) ? [{ name: HOME_PAGE, route: '/' }] : [];
}

// An unloaded registry is distinct from a loaded registry with no matching page.
export function resolvePageRoute(path: string, pages: PageRoute[] | undefined) {
  const preview = '/workspace-preview';
  const route = path === preview ? '/' : path.startsWith(preview + '/') ? path.slice(preview.length) : path;
  if (route !== '/') return null;
  if (!pages) return undefined;
  return pages.find(page => page.route === route && page.name === HOME_PAGE)?.name ?? null;
}
