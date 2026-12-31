import { readFile } from 'node:fs/promises';
import { managePage, pageRegistry } from './pages';
import { signer } from '../agent/state';
import { readThemes } from '../compiler/theme';
import { DatabaseSourceProvider } from '../storage/database';
import libraries from '../../../dist/libraries.json' with { type: 'json' };
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHmac } from 'node:crypto';
import { loginHTML, setupPage } from '../auth/login';
import { login, session, sessionKey } from '../auth/session';
import { setup, localRequest, type development } from '../auth/setup';
import { administrator } from '../users/admin';
import { addUser, empty, verifyUser } from '../users/user';
import { grant, membership } from '../permissions/access';
import { commitBatch, createWorkspace, openDatabase, snapshot, transaction } from '../database/store';
import { routes, coreVersion, workspaceTemplate, html, editorHTML, chatHTML } from '../site';
import { pagesPanel, adminPage, deniedPage, backofficePage, designPage } from './backoffice';
import { LiveWorkspace } from './live';
import { isAgentRoute } from '../api/agent';

async function body(req: IncomingMessage, limit = 8192) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) throw new Error('Request too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}
export async function hosted(secret: string, dev: ReturnType<typeof development>) {
  const { backoffice: landing, admin } = routes;
  if (!landing || !admin || !routes.design || !routes.pages)
    throw new Error('Missing backoffice routes. Run npm run build.');
  const db = openDatabase();
  const setupToken = await setup(db, dev);
  const rooms = new Map<string, LiveWorkspace>();
  const validate = () => {
    for (const room of rooms.values()) room.validate();
  };
  return async (req: IncomingMessage, res: ServerResponse, path: string) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reply = (code: number, text: string, type = 'text/html') => {
      res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' }).end(text);
    };
    const json = (code: number, value: unknown) => reply(code, JSON.stringify(value), 'application/json');
    const redirect = (location: string) => {
      res.writeHead(303, { Location: location }).end();
    };
    const origin = process.env.WISP_PUBLIC_ORIGIN || 'http://' + req.headers.host;
    const post = req.method === 'POST';
    if (post && req.headers.origin !== origin) return json(403, { error: 'Invalid origin' });
    if (!post && req.method !== 'GET' && req.method !== 'HEAD')
      return json(405, { error: 'Unsupported method' });
    const token = req.headers.cookie?.match(/(?:^|; *)wisp_session=([a-f0-9]{64})(?:;|$)/)?.[1] ?? '';
    const id = sessionKey(token);
    const cookie = (value: string) =>
      res.setHeader('Set-Cookie', [
        'wisp_session=' +
          value +
          '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
          (value ? 86400 : 0) +
          (origin.startsWith('https:') ? '; Secure' : ''),
        'wisp_agent=; Path=/__agent; Max-Age=0; HttpOnly; SameSite=Strict',
      ]);
    const current = session(db, id);
    const first = setupToken && empty(db);
    if (path === '/invite') return reply(404, 'Page not found');
    if (first && !path.startsWith('/__') && path !== '/setup') return redirect('/setup');
    if (path === landing || path === admin) {
      if (!current) return redirect('/login');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Frame-Options', 'DENY');
      const superuser = administrator(db, id);
      if (path === landing)
        return post ? reply(405, 'Method not allowed') : reply(200, backofficePage(superuser));
      if (!superuser) return reply(403, deniedPage());
      if (!post) return reply(200, adminPage());
      const fields = new URLSearchParams(await body(req));
      if (!administrator(db, id)) return reply(403, deniedPage());
      if (fields.has('action')) return reply(400, adminPage('Unknown action.'));
      try {
        await addUser(db, fields.get('name') ?? '', fields.get('password') ?? '', () =>
          administrator(db, id),
        );
      } catch {
        if (!administrator(db, id)) return reply(403, deniedPage());
        return reply(400, adminPage('Could not create account. Check the username and password.'));
      }
      return reply(200, adminPage('Account created.'));
    }
    if (path === '/setup') {
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Frame-Options', 'DENY');
      if (!first) return reply(404, 'Setup closed');
      if (!post) return reply(200, setupPage());
      const fields = new URLSearchParams(await body(req));
      const submitted = fields.get('token') ?? '';
      if (submitted !== setupToken) return reply(403, setupPage('Check the token in the server terminal.'));
      try {
        await addUser(db, fields.get('name') ?? '', fields.get('password') ?? '', () => empty(db));
      } catch {
        return reply(400, setupPage('Could not create account. Check the username and password.'));
      }
      return redirect('/login');
    }
    const automatic = dev?.auto && !current && path === '/' && req.method === 'GET' && localRequest(req);
    if (path === routes.login || automatic) {
      if (!post && !automatic) return reply(200, loginHTML);
      const fields = automatic ? undefined : new URLSearchParams(await body(req));
      const user = fields
        ? await verifyUser(db, fields.get('name') ?? '', fields.get('password') ?? '')
        : await verifyUser(db, dev!.name, dev!.password);
      if (!user && automatic) return redirect('/login');
      if (!user)
        return reply(
          401,
          loginHTML.replace('<button>', '<p role="alert">Invalid username or password</p><button>'),
        );
      const next = login(db, user, await workspaceTemplate());
      db.prepare('DELETE FROM sessions WHERE id=?').run(id);
      cookie(next);
      redirect(landing);
      validate();
      return;
    }
    if (post && path === '/__logout') {
      db.prepare('DELETE FROM sessions WHERE id=?').run(id);
      cookie('');
      redirect('/login');
      validate();
      return;
    }
    const internal = path.startsWith('/__');
    const query = new URL(req.url!, origin).searchParams;
    const management = path === routes.pages;
    const slug = /^\/page\/([a-z0-9-]+)$/.exec(path)?.[1];
    const page =
      management ||
      !!slug ||
      [
        routes.home,
        routes.design,
        '/workspace-preview',
        '/workspace-preview/',
        routes.editor,
        routes.chat,
      ].includes(path);
    if (!page && !internal) return reply(404, 'Page not found');
    if (!current) return internal ? json(401, { error: 'Login required' }) : redirect('/login');
    const { user, workspace } = current;
    const authorized = () => session(db, id)?.workspace === workspace && membership(db, user, workspace);
    const role = authorized();
    if (!role) {
      db.prepare('DELETE FROM sessions WHERE id=?').run(id);
      return internal ? json(403, { error: 'Access revoked' }) : redirect('/login');
    }
    if (post && req.headers['x-wisp-context'] && ['/__select', '/__member', '/__create'].includes(path))
      return json(403, { error: 'Workspace management outside page scope' });
    if (post && ['/__select', '/__create', '/__member'].includes(path)) {
      const fields = new URLSearchParams(await body(req));
      const name = fields.get('name')?.trim() ?? '';
      const target = fields.get('workspace') ?? '';
      const starter = path === '/__create' ? await workspaceTemplate() : {};
      const success = transaction(db, () => {
        if (!authorized()) return false;
        if (path === '/__member')
          return target === workspace && grant(db, user, workspace, name, fields.get('role') ?? '');
        if (path === '/__create' && (!name || name.length > 80)) return false;
        const next = path === '/__create' ? createWorkspace(db, user, name, starter) : target;
        if (!membership(db, user, next)) return false;
        db.prepare('UPDATE sessions SET workspace=? WHERE id=?').run(next, id);
        return true;
      });
      if (!success) return json(403, { error: 'Invalid account, workspace or permission' });
      redirect('/');
      validate();
      return;
    }
    const registry = pageRegistry(db, workspace);
    const supplied = req.headers['x-wisp-context'] ?? query.get('context');
    const prefix = typeof supplied === 'string' ? supplied.split('.')[0] : '';
    const overlay = path === routes.chat ? query.has('overlay') : internal && prefix === 'overlay';
    const selected =
      internal && typeof supplied === 'string'
        ? supplied.split('.')[1]
        : path === routes.editor || path === routes.chat || path.startsWith('/workspace-preview')
          ? query.get('page')
          : null;
    const active = registry.find((p) => (slug ? p.slug === slug : p.id === (selected || workspace)));
    if (!active) return internal ? json(409, { error: 'Page unavailable' }) : reply(404, 'Page not found');
    const sourceId = active.id;
    const valid = () =>
      authorized() && db.prepare('SELECT 1 FROM pages WHERE workspace=? AND id=?').get(workspace, sourceId);
    const scope = (overlay ? 'overlay' : 'page') + '.' + sourceId + '.';
    const context =
      scope +
      createHmac('sha256', secret)
        .update('document:' + id + workspace + scope)
        .digest('hex');
    if (supplied && supplied !== context) return json(409, { error: 'Workspace changed' });
    if (management) {
      res.setHeader('X-Frame-Options', 'DENY');
      if (!post) return reply(200, pagesPanel(registry, role !== 'read', context));
      const form = new URLSearchParams(await body(req));
      if (form.get('context') !== context) return reply(409, 'Workspace changed. Refresh Pages.');
      const result = transaction(db, () => {
        const permission = authorized();
        if (!permission || permission === 'read') return;
        return managePage(db, workspace, form);
      });
      if (!result) return reply(403, 'Write access required');
      if (!result.location)
        return reply(400, pagesPanel(pageRegistry(db, workspace), true, context, result.error, form));
      if (result.deleted) {
        rooms.get(result.deleted)?.dispose();
        rooms.delete(result.deleted);
      }
      if (form.get('action') === 'rename') {
        const renamed = pageRegistry(db, workspace).find((p) => p.id === form.get('id'));
        if (renamed) rooms.get(renamed.id)?.registryChanged(renamed);
      }
      return redirect(result.location);
    }
    if (path === routes.design) {
      res.setHeader('X-Frame-Options', 'DENY');
      return post ? reply(405, 'Method not allowed') : reply(200, designPage(context));
    }
    if (path === '/__design') {
      if (overlay || sourceId !== workspace)
        return json(403, { error: 'Design reference outside page scope' });
      const source = new DatabaseSourceProvider(db, workspace);
      const layers = await readThemes(source, 'home');
      if (!authorized()) return json(403, { error: 'Access revoked' });
      return json(200, { layers, libraries: Object.keys(libraries) });
    }
    if (page) {
      const document = path === routes.editor ? editorHTML : path === routes.chat ? chatHTML : html;
      return reply(
        200,
        document.replace(
          '<html ',
          '<html data-page="' +
            sourceId +
            '" data-slug="' +
            active.slug +
            '" data-storage-scope="' +
            user +
            '.' +
            sourceId +
            '" data-context="' +
            context +
            '" data-workspace="' +
            workspace +
            '" ',
        ),
      );
    }
    const historySecret = createHmac('sha256', secret)
      .update('history:' + user + workspace + sourceId)
      .digest('hex');
    if (path === '/__shared-components' && overlay && supplied) {
      const button = await readFile(new URL('../../frontend/components/button.tsx', import.meta.url), 'utf8');
      return valid() ? json(200, { 'shared/button.tsx': button }) : json(403, { error: 'Access revoked' });
    }
    if (path === '/__history') {
      if (!overlay || !supplied) return json(403, { error: 'Overlay required' });
      const history = () =>
        db.prepare('SELECT version,value FROM page_history WHERE page=? AND user=?').get(sourceId, user);
      if (!post) {
        const row = history();
        if (!row) return json(200, { version: 0, items: [] });
        const saved = JSON.parse(String(row.value));
        // Re-sign verified completed history so rotating the server key does not strand a conversation.
        const state = await (await signer(historySecret)).seal(saved.completed);
        return valid()
          ? json(200, { version: row.version, items: saved.items, state })
          : json(403, { error: 'Access revoked' });
      }
      const { state, items, version } = JSON.parse(await body(req, 16 * 1024 * 1024));
      const signed = await (await signer(historySecret)).open(state);
      if (signed.run || !Array.isArray(items) || !valid()) return json(403, { error: 'Invalid history' });
      const saved = transaction(db, () => {
        if ((history()?.version ?? 0) !== version) return false;
        db.prepare('INSERT OR REPLACE INTO page_history VALUES(?,?,?,?)').run(
          sourceId,
          user,
          version + 1,
          JSON.stringify({ items, completed: signed }),
        );
        return true;
      });
      return json(saved ? 200 : 409, { version: version + 1 });
    }
    if (path === '/__records') {
      if (!post || !supplied || overlay) return json(403, { error: 'App scope required' });
      const { scope, key, action, value } = JSON.parse(await body(req, 1024 * 1024));
      if (!valid() || !['private', 'shared'].includes(scope) || typeof key !== 'string' || !key)
        return json(400, { error: 'Invalid record' });
      const args = [sourceId, scope === 'private' ? user : '', key];
      if (action === 'get') {
        const row = db
          .prepare('SELECT value FROM page_records WHERE page=? AND owner=? AND key=?')
          .get(...args);
        return json(200, row ? JSON.parse(String(row.value)) : null);
      }
      if (scope === 'shared' && authorized() === 'read') return json(403, { error: 'Write access required' });
      if (action === 'set' && value !== undefined)
        db.prepare('INSERT OR REPLACE INTO page_records VALUES(?,?,?,?)').run(...args, JSON.stringify(value));
      else if (action === 'delete')
        db.prepare('DELETE FROM page_records WHERE page=? AND owner=? AND key=?').run(...args);
      else return json(400, { error: 'Invalid operation' });
      return json(200, null);
    }
    if (isAgentRoute(path))
      return {
        credential: createHmac('sha256', secret)
          .update(id + workspace)
          .digest('hex'),
        state: overlay ? historySecret : undefined,
      };
    if (path === '/__source-mode') return json(200, { mode: 'database', coreVersion });
    if (path === '/__context') return json(200, { workspace });
    let room = rooms.get(sourceId);
    if (!room) {
      room = new LiveWorkspace(db, workspace, coreVersion, sourceId);
      rooms.set(sourceId, room);
    }
    if (path === '/__events') return room.subscribe(id, res, active);
    if (path === '/__remote-files') {
      const state = snapshot(db, sourceId);
      res.setHeader('X-Revision', state.revision);
      return json(200, state.files);
    }
    if (post && path === '/__remote-batch') {
      const input = JSON.parse(await body(req, 16 * 1024 * 1024));
      const saved = transaction(db, () => {
        const permission = authorized();
        if (!permission || permission === 'read') return false;
        if (!valid()) return false;
        if (
          (overlay || sourceId !== workspace) &&
          input.changes.some((op: Record<string, string>) =>
            [op.path, op.from, op.to].includes('design/theme.ts'),
          )
        )
          return false;
        return commitBatch(db, sourceId, input.revision, input.changes);
      });
      if (saved === false) return json(403, { error: 'Write access required' });
      if (!saved)
        return json(409, {
          code: 'CONFLICT',
          error: 'Workspace changed. Resolve the conflict before saving.',
        });
      room.changed(saved.sourceRevision);
      if (saved.changedPaths.includes('design/theme.ts')) {
        for (const other of rooms.values()) {
          if (other.workspace === workspace && other !== room)
            other.changed(snapshot(db, other.sourceId).revision);
        }
      }
      return json(200, saved);
    }
    if (path === '/__bundle') {
      await room.ensure();
      return valid() ? json(200, room.bundle()) : json(403, { error: 'Page unavailable' });
    }
    if (path === '/__page/home' || path === '/__remote-diagnostics') {
      await room.ensure();
      if (!valid()) return json(403, { error: 'Access revoked' });
      return json(200, path === '/__page/home' ? room.entry() : room.status);
    }
    if (path.startsWith('/__modules/')) {
      const code = room.module(req.url!);
      return code === undefined ? reply(404, 'Unknown module') : reply(200, code, 'text/javascript');
    }
    return json(404, { error: 'Unknown service' });
  };
}
