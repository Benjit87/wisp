import { session } from '../auth/session';
import type { DB } from '../database/store';
import { isSuperuser } from './user';

export function administrator(db: DB, id: string) {
  const current = session(db, id);
  return !!current && isSuperuser(db, current.user);
}
