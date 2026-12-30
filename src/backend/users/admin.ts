import { randomBytes } from 'node:crypto';
import { session, sessionKey } from '../auth/session';
import { transaction, type DB } from '../database/store';
import { isSuperuser } from './user';

export function administrator(db: DB, id: string) {
  const current = session(db, id);
  return !!current && isSuperuser(db, current.user);
}

export function invite(db: DB, id: string) {
  return transaction(db, () => {
    if (!administrator(db, id)) throw new Error('Superuser required');
    const token = randomBytes(32).toString('hex');
    db.prepare('DELETE FROM invitations WHERE expires<=?').run(Date.now());
    db.prepare('INSERT INTO invitations VALUES(?,?)').run(sessionKey(token), Date.now() + 86400000);
    return token;
  });
}

export function consume(db: DB, token: string) {
  return db.prepare('DELETE FROM invitations WHERE digest=? AND expires>?')
    .run(sessionKey(token), Date.now()).changes === 1;
}
