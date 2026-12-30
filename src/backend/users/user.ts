import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { transaction, type DB } from '../database/store';

const derive = promisify(scrypt);
async function credentials(name: string, password: string) {
  if (!/^[\w.-]{1,64}$/.test(name) || password.length < 12)
    throw new Error('Use a simple username and at least 12 password characters');
  const salt = randomBytes(16).toString('hex');
  const key = (await derive(password, salt, 64)) as Buffer;
  return salt + ':' + key.toString('hex');
}

export function empty(db: DB) {
  return !db.prepare('SELECT 1 FROM users LIMIT 1').get();
}

export function isSuperuser(db: DB, user: string) {
  return !!db.prepare('SELECT 1 FROM superusers WHERE user=?').get(user);
}

// Hash before acquiring the write lock. Recheck authorization and consume any invite inside it.
export async function addUser(db: DB, name: string, password: string, allowed = () => true) {
  const hash = await credentials(name, password);
  return transaction(db, () => {
    if (!allowed()) throw new Error('Registration unavailable');
    const first = empty(db);
    const id = randomUUID();
    db.prepare('INSERT INTO users VALUES(?,?,?)').run(id, name, hash);
    if (first) db.prepare('INSERT INTO superusers VALUES(?)').run(id);
    return id;
  });
}

export async function recover(db: DB, name: string, password?: string) {
  const hash = password === undefined ? undefined : await credentials(name, password);
  transaction(db, () => {
    const row = db.prepare('SELECT id FROM users WHERE name=?').get(name);
    if (!row) throw new Error('Unknown account');
    if (hash) db.prepare('UPDATE users SET password=? WHERE id=?').run(hash, row.id);
    else db.prepare('INSERT OR IGNORE INTO superusers VALUES(?)').run(row.id);
    db.prepare('DELETE FROM sessions WHERE user=?').run(row.id);
  });
}

export async function verifyUser(db: DB, name: string, password: string) {
  const row = db.prepare('SELECT id,password FROM users WHERE name=?').get(name);
  const [salt, hash] = String(row?.password ?? 'missing:').split(':');
  const key = (await derive(password, salt, 64)) as Buffer;
  return row && timingSafeEqual(key, Buffer.from(hash, 'hex')) ? String(row.id) : undefined;
}
