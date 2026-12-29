import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { DB } from '../database/store';

const derive = promisify(scrypt);
export async function addUser(db: DB, name: string, password: string) {
  if (!/^[\w.-]{1,64}$/.test(name) || password.length < 12)
    throw new Error('Use a simple username and at least 12 password characters');
  const salt = randomBytes(16).toString('hex');
  const key = (await derive(password, salt, 64)) as Buffer;
  db.prepare('INSERT INTO users VALUES(?,?,?)').run(randomUUID(), name, salt + ':' + key.toString('hex'));
}

export async function verifyUser(db: DB, name: string, password: string) {
  const row = db.prepare('SELECT id,password FROM users WHERE name=?').get(name);
  const [salt, hash] = String(row?.password ?? 'missing:').split(':');
  const key = (await derive(password, salt, 64)) as Buffer;
  return row && timingSafeEqual(key, Buffer.from(hash, 'hex')) ? String(row.id) : undefined;
}
