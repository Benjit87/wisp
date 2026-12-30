import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { applySourceOperations, type FileOperation, type SourceSnapshot } from '../../shared/source-operations';

export function openDatabase(file = process.env.WISP_DB || 'wisp.sqlite') {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, password TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS superusers(user TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS invitations(digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY, name TEXT NOT NULL, files TEXT NOT NULL, revision TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS memberships(user TEXT REFERENCES users, workspace TEXT REFERENCES workspaces,
      role TEXT CHECK(role IN ('owner','read','write')), PRIMARY KEY(user,workspace));
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, user TEXT REFERENCES users, workspace TEXT REFERENCES workspaces, expires INTEGER NOT NULL);
  `);
  return db;
}
export type DB = ReturnType<typeof openDatabase>;
export function transaction<T>(db: DB, action: () => T) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function createWorkspace(db: DB, user: string, name: string, files: SourceSnapshot) {
  const id = randomUUID();
  db.prepare('INSERT INTO workspaces VALUES(?,?,?,?)').run(id, name, JSON.stringify(files), randomUUID());
  db.prepare('INSERT INTO memberships VALUES(?,?,?)').run(user, id, 'owner');
  return id;
}

export function snapshot(db: DB, workspace: string) {
  const row = db.prepare('SELECT files,revision FROM workspaces WHERE id=?').get(workspace)!;
  return { files: JSON.parse(String(row.files)) as SourceSnapshot, revision: String(row.revision) };
}

export function commitBatch(db: DB, workspace: string, expected: string, changes: FileOperation[]) {
  const current = snapshot(db, workspace);
  if (current.revision !== expected) return null;
  const result = applySourceOperations(current.files, changes);
  const sourceRevision = randomUUID();
  db.prepare('UPDATE workspaces SET files=?,revision=? WHERE id=?').run(
    JSON.stringify(result.files),
    sourceRevision,
    workspace
  );
  return { ...result, sourceRevision };
}
