import { randomUUID } from 'node:crypto';
import { snapshot, type DB } from '../database/store';

export type Page = { id: string; slug: string };

// Home keeps its existing workspace source and revision. Other pages get independent
// source roots, each mounted as home/ for the single-page compiler and editor.
export function pageRegistry(db: DB, workspace: string) {
  return db
    .prepare("SELECT id,slug FROM pages WHERE workspace=? ORDER BY slug='home' DESC,slug")
    .all(workspace) as Page[];
}

export function managePage(db: DB, workspace: string, form: URLSearchParams) {
  const action = form.get('action');
  const slug = form.get('slug') ?? '';
  const pages = pageRegistry(db, workspace);
  const source = pages.find((p) => p.id === form.get('id') && p.slug === form.get('original'));
  if (action !== 'create' && !source) return { error: 'Page changed. Refresh and try again.' };
  if (action === 'rename' || action === 'delete') {
    if (!source || source.id === workspace) return { error: 'Home is protected.' };
    if (action === 'delete' && form.get('confirm') !== source.slug)
      return { error: 'Confirm the page name.' };
  }
  if (action !== 'delete') {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug))
      return { error: 'Use lowercase letters, digits and single hyphens between words.' };
    if (
      pages.some((p) => p.slug === slug) ||
      db.prepare('SELECT 1 FROM retired_slugs WHERE workspace=? AND slug=?').get(workspace, slug)
    )
      return { error: 'That address is in use or permanently retired.' };
  }
  if (action === 'create' || action === 'duplicate') {
    const files =
      action === 'duplicate'
        ? snapshot(db, source!.id).files
        : { 'home/index.tsx': 'export default function Page() { return null; }' };
    if (!files['home/index.tsx']) return { error: 'Source page has no entry.' };
    delete files['design/theme.ts'];
    db.prepare('INSERT INTO pages VALUES(?,?,?,?,?)').run(
      workspace,
      randomUUID(),
      slug,
      JSON.stringify(files),
      randomUUID(),
    );
    return { location: '/page/' + slug };
  }
  if (!source || (action !== 'rename' && action !== 'delete')) return { error: 'Unknown action.' };
  db.prepare('INSERT INTO retired_slugs VALUES(?,?)').run(workspace, source.slug);
  if (action === 'rename') db.prepare('UPDATE pages SET slug=? WHERE id=?').run(slug, source.id);
  else db.prepare('DELETE FROM pages WHERE id=?').run(source.id);
  return { location: '/backoffice/pages', deleted: action === 'delete' ? source.id : undefined };
}
