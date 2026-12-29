import { randomBytes, createHash } from 'node:crypto';
import { createWorkspace, transaction, type DB } from '../database/store';
import type { SourceSnapshot } from '../../shared/source-operations';

export const sessionKey = (token: string) => createHash('sha256').update(token).digest('hex');
export function login(db: DB, user: string, starter: SourceSnapshot) {
  const token = randomBytes(32).toString('hex');
  transaction(db, () => {
    const first = db
      .prepare("SELECT workspace FROM memberships WHERE user=? AND role='owner' ORDER BY rowid LIMIT 1")
      .get(user);
    const workspace = first?.workspace ?? createWorkspace(db, user, 'Personal', starter);
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(
      sessionKey(token),
      user,
      workspace,
      Date.now() + 86400000
    );
  });
  return token;
}
export function session(db: DB, id: string) {
  return db.prepare('SELECT user,workspace FROM sessions WHERE id=? AND expires>?').get(id, Date.now()) as
    | { user: string; workspace: string }
    | undefined;
}
