import { isCorePageSource } from './page-source';

export interface PageRoute {
  name: string;
  route: string;
}

export function discoverPageRoutes(files: string[]): PageRoute[] {
  return files.flatMap(file => {
    const match = /^([a-zA-Z0-9_-]+)\/index\.tsx$/.exec(file);
    if (!match || isCorePageSource(file) || match[1] === 'editor' || match[1] === 'workspace-preview') return [];
    return [{ name: match[1], route: '/' + match[1] }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}
