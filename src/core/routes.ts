import { isCorePageSource } from './page-source';

export interface PageRoute {
  name: string;
  route: string;
}

export function isPageName(name: string) {
  return /^[a-zA-Z0-9_-]+$/.test(name) && !isCorePageSource(name) && name !== 'editor' && name !== 'workspace-preview';
}

export function discoverPageRoutes(files: string[]): PageRoute[] {
  return files.flatMap(file => {
    const match = /^([a-zA-Z0-9_-]+)\/index\.tsx$/.exec(file);
    if (!match || !isPageName(match[1])) return [];
    return [{ name: match[1], route: '/' + match[1] }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}
