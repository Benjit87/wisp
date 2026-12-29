import type { DB } from '../database/store';
export function membership(db: DB, user: string, workspace: string) {
  return db.prepare('SELECT role FROM memberships WHERE user=? AND workspace=?').get(user, workspace)?.role;
}
export function grant(db: DB, user: string, workspace: string, name: string, role: string) {
  if (membership(db, user, workspace) !== 'owner') return false;
  const target = db.prepare('SELECT id FROM users WHERE name=?').get(name)?.id;
  if (!target || target === user) return false;
  if (role === 'remove') db.prepare('DELETE FROM memberships WHERE user=? AND workspace=?').run(target, workspace);
  else if (role === 'read' || role === 'write') {
    db.prepare(
      'INSERT INTO memberships VALUES(?,?,?) ON CONFLICT(user,workspace) DO UPDATE SET role=excluded.role'
    ).run(target, workspace, role);
  } else return false;
  return true;
}
