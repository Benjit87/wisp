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
