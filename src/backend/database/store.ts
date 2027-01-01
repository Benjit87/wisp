import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import {
  applySourceOperations,
  type FileOperation,
  type SourceSnapshot,
} from '../../shared/source-operations';

const systemRole = "role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user','superuser'))";

const tables = {
  pages: `workspace TEXT NOT NULL REFERENCES workspaces, id TEXT PRIMARY KEY, slug TEXT NOT NULL,
    files TEXT, revision TEXT, UNIQUE(workspace,slug)`,
  retired_slugs: `workspace TEXT REFERENCES workspaces, slug TEXT, PRIMARY KEY(workspace,slug)`,
  page_records: `page TEXT REFERENCES pages ON DELETE CASCADE, owner TEXT NOT NULL, key TEXT NOT NULL,
    value TEXT NOT NULL, PRIMARY KEY(page,owner,key)`,
  page_history: `page TEXT REFERENCES pages ON DELETE CASCADE, user TEXT REFERENCES users,
    version INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY(page,user)`,
  users: `id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, password TEXT NOT NULL, ${systemRole}`,
  workspaces: `id TEXT PRIMARY KEY, name TEXT NOT NULL, files TEXT NOT NULL, revision TEXT NOT NULL`,
  memberships: `user TEXT REFERENCES users, workspace TEXT REFERENCES workspaces,
      role TEXT CHECK(role IN ('owner','read','write')), PRIMARY KEY(user,workspace)`,
  sessions: `id TEXT PRIMARY KEY, user TEXT REFERENCES users, workspace TEXT REFERENCES workspaces, expires INTEGER NOT NULL`,
};

function connect(file: string, mode: 'rw' | 'rwc') {
  const db = new DatabaseSync(pathToFileURL(file).href + '?mode=' + mode);
  db.exec('PRAGMA busy_timeout=5000');
  return db;
}

function databaseFile() {
  return process.env.WISP_DB || 'wisp.sqlite';
}

export function initializeDatabase(file = databaseFile()) {
  const db = connect(file, 'rwc');
  try {
    transaction(db, () => {
      for (const [name, columns] of Object.entries(tables)) {
        db.exec(`CREATE TABLE IF NOT EXISTS ${name}(${columns})`);
      }
      migrateSystemRoles(db);
      db.exec("INSERT OR IGNORE INTO pages(workspace,id,slug) SELECT id,id,'home' FROM workspaces");
    });
  } finally {
    db.close();
  }
}

export function openDatabase(file = databaseFile()) {
  let db: DatabaseSync;
  try {
    db = connect(file, 'rw');
  } catch (cause) {
    throw new Error(`Cannot open ${file}. If missing, run npm run db:init.`, { cause });
  }
  try {
    const rows = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all();
    const existing = new Set(rows.map((row) => row.name));
    const missing = Object.keys(tables).filter((name) => !existing.has(name));
    if (missing.length) {
      throw new Error(`Missing tables in ${file}: ${missing.join(', ')}. Run npm run db:init.`);
    }
    if (!hasSystemRole(db)) throw new Error(`Missing users.role in ${file}. Run npm run db:init.`);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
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
  db.prepare("INSERT INTO pages(workspace,id,slug) VALUES(?,?,'home')").run(id, id);
  db.prepare('INSERT INTO memberships VALUES(?,?,?)').run(user, id, 'owner');
  return id;
}

export function snapshot(db: DB, workspace: string): { files: SourceSnapshot; revision: string } {
  let row = db.prepare('SELECT files,revision FROM workspaces WHERE id=?').get(workspace);
  if (!row) {
    row = db
      .prepare(
        `SELECT p.files,p.revision,json_extract(w.files,'$."design/theme.ts"') AS theme
      FROM pages p JOIN workspaces w ON p.workspace=w.id WHERE p.id=?`,
      )
      .get(workspace);
    if (!row) throw new Error('Page unavailable');
    const files = JSON.parse(String(row.files)) as SourceSnapshot;
    if (typeof row.theme === 'string') files['design/theme.ts'] = row.theme;
    return { files, revision: String(row.revision) };
  }
  return { files: JSON.parse(String(row.files)) as SourceSnapshot, revision: String(row.revision) };
}

export function commitBatch(db: DB, workspace: string, expected: string, changes: FileOperation[]) {
  const current = snapshot(db, workspace);
  if (current.revision !== expected) return null;
  const result = applySourceOperations(current.files, changes);
  const sourceRevision = randomUUID();
  const home = db.prepare('SELECT 1 FROM workspaces WHERE id=?').get(workspace);
  const files = { ...result.files };
  if (!home) delete files['design/theme.ts'];
  db.prepare('UPDATE ' + (home ? 'workspaces' : 'pages') + ' SET files=?,revision=? WHERE id=?').run(
    JSON.stringify(files),
    sourceRevision,
    workspace,
  );
  return { ...result, sourceRevision };
}

function hasSystemRole(db: DB) {
  return !!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name='role'").get();
}

// Called inside the initialization transaction, including the schema changes.
function migrateSystemRoles(db: DB) {
  const legacy = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='superusers'").get();
  const hadRole = hasSystemRole(db);
  if (hadRole && !legacy) return;

  const count = db.prepare('SELECT COUNT(*) AS total FROM users');
  const before = count.get()!.total;
  if (!hadRole) {
    db.exec(`ALTER TABLE users ADD COLUMN ${systemRole}`);
    if (legacy) db.exec("UPDATE users SET role='superuser' WHERE id IN (SELECT user FROM superusers)");
  }
  if (count.get()!.total !== before) throw new Error('Account count changed during role migration');
  if (!legacy) return;

  // A partially migrated database must agree in both directions before dropping grants.
  const mismatch = db.prepare(`
    SELECT 1 FROM users u
    WHERE u.role IS NOT CASE WHEN EXISTS (SELECT 1 FROM superusers s WHERE s.user=u.id)
      THEN 'superuser' ELSE 'user' END
    UNION ALL
    SELECT 1 FROM superusers s WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id=s.user)
    LIMIT 1
  `).get();
  if (mismatch) throw new Error('Role migration conflict between users.role and legacy superusers');
  db.exec('DROP TABLE superusers');
}
