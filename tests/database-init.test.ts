import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { recover } from '../src/backend/users/user';
import { initializeDatabase, openDatabase } from '../src/backend/database/store';

test('only db:init creates missing tables and repeated runs preserve data', t => {
  const dir = mkdtempSync(join(tmpdir(), 'wisp-init-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'test database.sqlite');
  const init = () => execFileSync('npm', ['run', 'db:init'], {
    env: { ...process.env, WISP_DB: file },
  });

  assert.throws(() => openDatabase(file), /npm run db:init/);
  assert.equal(existsSync(file), false);
  init();
  const db = openDatabase(file);
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(row => row.name),
    ['memberships', 'page_chat_history', 'pages', 'sessions', 'users', 'workspaces']);
  db.exec("INSERT INTO users(id,name,password) VALUES ('1', 'alice', 'hash'); DROP TABLE sessions");
  db.close();

  assert.throws(() => openDatabase(file), /sessions.*npm run db:init/);
  const partial = new DatabaseSync(file, { readOnly: true });
  assert.equal(partial.prepare("SELECT name FROM sqlite_schema WHERE name='sessions'").get(), undefined);
  partial.close();

  init();
  const restored = openDatabase(file);
  const schema = "SELECT name, sql FROM sqlite_schema ORDER BY name";
  const before = restored.prepare(schema).all();
  restored.close();
  init();
  const reopened = openDatabase(file);
  assert.deepEqual(reopened.prepare(schema).all(), before);
  assert.equal(reopened.prepare("SELECT name FROM users WHERE id='1'").get()?.name, 'alice');
  reopened.close();
});

function roleFixture(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'wisp-roles-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'roles.sqlite');
  initializeDatabase(file);
  const db = openDatabase(file);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='superusers'").get(), undefined);
  db.exec("INSERT INTO users(id,name,password) VALUES ('1','a','hash'),('2','b','hash'),('3','c','hash')");
  assert.equal(db.prepare("SELECT count(*) AS n FROM users WHERE role='user'").get()?.n, 3);
  assert.throws(() => db.exec("UPDATE users SET role='owner'"), /CHECK/);
  assert.throws(() => db.exec('UPDATE users SET role=NULL'), /NOT NULL/);
  return { file, db };
}

const grants = 'CREATE TABLE superusers(user TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE)';
const roles = (db: DatabaseSync) => db.prepare('SELECT role FROM users ORDER BY id').all().map(row => row.role);

test('role migration retains grants, references, promotions and password reset roles', async t => {
  const { file, db } = roleFixture(t);
  db.exec(`ALTER TABLE users DROP COLUMN role;
    ${grants};
    INSERT INTO superusers VALUES('1'),('3');
    INSERT INTO workspaces VALUES('w','workspace','{}','rev');
    INSERT INTO memberships VALUES('2','w','owner');
    INSERT INTO sessions VALUES('s','1','w',123);
    INSERT INTO pages VALUES('w','p','shop','{}','rev');
    INSERT INTO page_chat_history VALUES('p','1',1,'history');`);
  db.close();
  assert.throws(() => openDatabase(file), /users.role.*db:init/);
  initializeDatabase(file);
  const migrated = openDatabase(file);
  assert.deepEqual(roles(migrated), ['superuser','user','superuser']);
  assert.equal(migrated.prepare("SELECT 1 FROM sqlite_schema WHERE name='superusers'").get(), undefined);
  assert.equal(migrated.prepare("SELECT count(*) AS n FROM users WHERE password='hash'").get()?.n, 3);
  assert.equal(migrated.prepare('SELECT role FROM memberships').get()?.role, 'owner');
  assert.equal(migrated.prepare('SELECT user FROM sessions').get()?.user, '1');
  assert.equal(migrated.prepare('SELECT value FROM page_chat_history').get()?.value, 'history');
  assert.deepEqual(migrated.prepare('PRAGMA foreign_key_check').all(), []);
  await recover(migrated, 'b');
  await recover(migrated, 'b', 'a-new-password');
  migrated.close();
  initializeDatabase(file);
  const reopened = openDatabase(file);
  assert.deepEqual(roles(reopened), ['superuser','superuser','superuser']);
  reopened.close();
});

for (const legacy of [true, false]) {
  test('no automatic promotions with ' + (legacy ? 'empty' : 'missing') + ' legacy grants', t => {
    const { file, db } = roleFixture(t);
    db.exec('ALTER TABLE users DROP COLUMN role');
    if (legacy) db.exec(grants);
    db.close();
    initializeDatabase(file);
    const migrated = openDatabase(file);
    assert.deepEqual(roles(migrated), ['user','user','user']);
    migrated.close();
  });
}

test('unmatched grants roll back schema changes and preserve the legacy table', t => {
  const { file, db } = roleFixture(t);
  db.exec(`ALTER TABLE users DROP COLUMN role; ${grants};
    PRAGMA foreign_keys=OFF; INSERT INTO superusers VALUES('unknown');`);
  db.close();
  assert.throws(() => initializeDatabase(file), /Role migration conflict/);
  const original = new DatabaseSync(file, {readOnly:true});
  assert.equal(original.prepare('SELECT user FROM superusers').get()?.user, 'unknown');
  assert.throws(() => original.prepare('SELECT role FROM users'), /no such column/);
  original.close();
});

test('coexisting role sources must agree before removing legacy grants', t => {
  const { file, db } = roleFixture(t);
  db.exec(`${grants}; INSERT INTO superusers VALUES('1'); UPDATE users SET role='superuser' WHERE id='2'`);
  db.close();
  assert.throws(() => initializeDatabase(file), /Role migration conflict/);
  const original = new DatabaseSync(file);
  assert.deepEqual(roles(original), ['user','superuser','user']);
  assert.equal(original.prepare('SELECT user FROM superusers').get()?.user, '1');
  original.exec("UPDATE superusers SET user='2'");
  original.close();
  initializeDatabase(file);
  const migrated = openDatabase(file);
  assert.deepEqual(roles(migrated), ['user','superuser','user']);
  assert.equal(migrated.prepare("SELECT 1 FROM sqlite_schema WHERE name='superusers'").get(), undefined);
  migrated.close();
});

test('initialization releases legacy slugs without changing active pages or their data', t => {
  const { file, db } = roleFixture(t);
  const retired = "SELECT 1 FROM sqlite_schema WHERE name='retired_slugs'";
  assert.equal(db.prepare(retired).get(), undefined);
  db.exec(`
    INSERT INTO workspaces VALUES('w','demo','{}','r1');
    INSERT INTO pages VALUES('w','p','shop','{"home/index.tsx":"original"}','r2');
    INSERT INTO page_chat_history VALUES('p','1',1,'history');
    CREATE TABLE retired_slugs(workspace TEXT REFERENCES workspaces, slug TEXT, PRIMARY KEY(workspace,slug));
    INSERT INTO retired_slugs VALUES('w','former');
  `);
  const contents = 'SELECT * FROM pages JOIN page_chat_history ON pages.id=page_chat_history.page';
  const before = db.prepare(contents).all();
  db.close();
  initializeDatabase(file);
  initializeDatabase(file);
  const migrated = openDatabase(file);
  assert.equal(migrated.prepare(retired).get(), undefined);
  assert.deepEqual(migrated.prepare(contents).all(), before);
  migrated.exec("INSERT INTO pages VALUES('w','other','former','{}','r3')");
  assert.throws(() => migrated.exec("UPDATE pages SET slug='shop' WHERE id='other'"), /UNIQUE/);
  migrated.close();
});
