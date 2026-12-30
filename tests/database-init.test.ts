import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openDatabase } from '../src/backend/database/store';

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
  db.exec("INSERT INTO users VALUES ('1', 'alice', 'hash'); DROP TABLE sessions");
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
