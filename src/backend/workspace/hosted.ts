import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHmac } from 'node:crypto';
import { loginHTML, controls } from '../auth/login';
import { login, session, sessionKey } from '../auth/session';
import { verifyUser } from '../users/user';
import { grant, membership } from '../permissions/access';
import { commitBatch, createWorkspace, openDatabase, snapshot, transaction } from '../database/store';
import { routes, coreVersion, workspaceTemplate, html, editorHTML, chatHTML } from '../site';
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
export function hosted(secret: string) {
  const db = openDatabase();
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
    if (!post && req.method !== 'GET' && req.method !== 'HEAD') return json(405, { error: 'Unsupported method' });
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
    if (path === routes.login) {
      if (!post) return reply(200, loginHTML);
      const fields = new URLSearchParams(await body(req));
      const user = await verifyUser(db, fields.get('name') ?? '', fields.get('password') ?? '');
      if (!user)
        return reply(
          401,
          loginHTML.replace('<button>', '<p role="alert">Invalid username or password</p><button>')
        );
      const next = login(db, user, await workspaceTemplate());
      db.prepare('DELETE FROM sessions WHERE id=?').run(id);
      cookie(next);
      redirect('/');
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
    const current = session(db, id);
    const internal = path.startsWith('/__');
    const page = [routes.home, '/workspace-preview', '/workspace-preview/', routes.editor, routes.chat].includes(
      path
    );
    if (!page && !internal) return reply(404, 'Page not found');
    if (!current) return internal ? json(401, { error: 'Login required' }) : redirect('/login');
    const { user, workspace } = current;
    const authorized = () => session(db, id)?.workspace === workspace && membership(db, user, workspace);
    const role = authorized();
    if (!role) {
      db.prepare('DELETE FROM sessions WHERE id=?').run(id);
      return internal ? json(403, { error: 'Access revoked' }) : redirect('/login');
    }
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
    const context = createHmac('sha256', secret)
      .update('document:' + id + workspace)
      .digest('hex');
    const supplied = req.headers['x-wisp-context'] ?? new URL(req.url!, origin).searchParams.get('context');
    if (supplied && supplied !== context) return json(409, { error: 'Workspace changed' });
    if (page) {
      const list = db
        .prepare('SELECT id,name,role FROM workspaces JOIN memberships ON workspace=id WHERE user=? ORDER BY name')
        .all(user) as { id: string; name: string; role: string }[];
      const document = path === routes.editor ? editorHTML : path === routes.chat ? chatHTML : html;
      const toolbar = path === '/' ? controls(workspace, list) : '';
      return reply(
        200,
        document
          .replace(
            '<html ',
            '<html data-storage-scope="' +
              user +
              '.' +
              workspace +
              '" data-context="' +
              context +
              '" data-workspace="' +
              workspace +
              '" '
          )
          .replace('<script type="module"', () => toolbar + '<script type="module"')
      );
    }
    if (isAgentRoute(path))
      return createHmac('sha256', secret)
        .update(id + workspace)
        .digest('hex');
    if (path === '/__source-mode') return json(200, { mode: 'database', coreVersion });
    if (path === '/__context') return json(200, { workspace });
    let room = rooms.get(workspace);
    if (!room) {
      room = new LiveWorkspace(db, workspace, coreVersion);
      rooms.set(workspace, room);
    }
    if (path === '/__events') return room.subscribe(id, res, snapshot(db, workspace).files);
    if (path === '/__remote-files') {
      const state = snapshot(db, workspace);
      res.setHeader('X-Revision', state.revision);
      return json(200, state.files);
    }
    if (post && path === '/__remote-batch') {
      const input = JSON.parse(await body(req, 16 * 1024 * 1024));
      const saved = transaction(db, () => {
        const permission = authorized();
        if (!permission || permission === 'read') return false;
        return commitBatch(db, workspace, input.revision, input.changes);
      });
      if (saved === false) return json(403, { error: 'Write access required' });
      if (!saved)
        return json(409, { code: 'CONFLICT', error: 'Workspace changed. Resolve the conflict before saving.' });
      room.changed(saved.sourceRevision);
      return json(200, saved);
    }
    if (path === '/__page/home' || path === '/__remote-diagnostics') {
      await room.ensure();
      if (!authorized()) return json(403, { error: 'Access revoked' });
      return json(200, path === '/__page/home' ? room.entry() : room.status);
    }
    if (path.startsWith('/__modules/')) {
      const code = room.module(req.url!);
      return code === undefined ? reply(404, 'Unknown module') : reply(200, code, 'text/javascript');
    }
    return json(404, { error: 'Unknown service' });
  };
}
