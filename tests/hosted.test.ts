import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { openDatabase } from '../src/backend/database/store';
import { addUser } from '../src/backend/users/user';
import { sandboxRoutes } from '../src/sandbox/routes';
import { selfHostedRoutes } from '../src/frontend/router/routes';

async function start(t: TestContext, database: string, args: string[] = []) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/backend/server.ts', ...args], {
    env: {
      ...process.env,
      PORT: '0',
      WISP_DB: database,
      WISP_SOURCE_PROVIDER: 'database',
      WISP_PUBLIC_ORIGIN: '',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await once(child, 'exit');
    }
  });
  const origin = await new Promise<string>((resolve, reject) => {
    child.once('exit', (code) => reject(new Error('Server exited: ' + code)));
    child.stdout.on('data', (data) => {
      const match = String(data).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
  });
  return (path: string, cookie = '', body?: string) =>
    fetch(origin + path, {
      redirect: 'manual',
      method: body === undefined ? 'GET' : 'POST',
      body,
      headers: { origin, cookie, ...(path.startsWith('/__agent') ? {'Content-Type':'application/json'} : {}) },
    });
}

test('self-hosted routes, isolated revisions, sharing and revocation', { timeout: 30000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'wisp-session-'));
  const file = join(dir, 'test.sqlite');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = openDatabase(file);
  const password = 'test-local-password';
  for (const name of ['alice', 'bob']) await addUser(db, name, password);
  db.close();
  const request = await start(t, file);
  for (const path of ['/', '/editor', '/chat', '/workspace-preview/']) {
    assert.equal((await request(path)).headers.get('location'), selfHostedRoutes.login);
  }
  assert.equal((await request('/login')).status, 200);
  assert.equal((await request('/login', '', 'name=alice&password=wrong')).status, 401);
  assert.equal((await request('/__remote-files')).status, 401);
  async function signIn(name: string) {
    const response = await request('/login', '', 'name=' + name + '&password=' + password);
    assert.equal(response.status, 303);
    return response.headers.get('set-cookie')!.split(';')[0];
  }
  const alice = await signIn('alice'),
    bob = await signIn('bob');
  for (const path of ['/', '/editor', '/chat']) assert.equal((await request(path, alice)).status, 200);
  assert.equal((await request('/unknown', alice)).status, 404);
  const { workspace } = await (await request('/__context', alice)).json();
  const select = () => request('/__select', bob, 'workspace=' + workspace);
  assert.equal((await select()).status, 403);
  const files = await request('/__remote-files', alice);
  const revision = files.headers.get('x-revision');
  const content = 'export default function Home(){return <p>Private example</p>}';
  const batch = (cookie: string, rev: string | null) =>
    request(
      '/__remote-batch',
      cookie,
      JSON.stringify({
        revision: rev,
        changes: [{ type: 'writeFile', path: 'home/index.tsx', content }],
      })
    );
  const saved = await batch(alice, revision);
  assert.equal(saved.status, 200);
  const { sourceRevision } = await saved.json();
  assert.equal((await batch(alice, revision)).status, 409);
  assert.notEqual((await (await request('/__remote-files', bob)).json())['home/index.tsx'], content);
  const entry = await (await request('/__page/home', alice)).json();
  assert.ok(entry.url, JSON.stringify(entry));
  assert.match(await (await request(entry.url, alice)).text(), /Private example/);
  assert.equal((await request(entry.url, bob)).status, 404);
  const grant = (role: string) => request('/__member', alice, 'workspace=' + workspace + '&name=bob&role=' + role);
  assert.equal((await grant('read')).status, 303);
  assert.equal((await select()).status, 303);
  assert.equal((await request(entry.url, bob)).status, 200);
  assert.equal((await batch(bob, sourceRevision)).status, 403);
  assert.equal((await grant('write')).status, 303);
  assert.equal((await batch(bob, sourceRevision)).status, 200);
  const stream = await request('/__events', bob);
  assert.equal((await grant('remove')).status, 303);
  assert.match(await stream.text(), /event: expired/);
  assert.equal((await request('/__remote-files', bob)).status, 403);
  assert.equal((await request('/__logout', alice, '')).status, 303);
  assert.equal((await request('/__remote-files', alice)).status, 401);
  const next = await signIn('alice');
  assert.equal((await (await request('/__remote-files', next)).json())['home/index.tsx'], content);
  assert.equal((await request('/__create', next, 'name=Another')).status, 303);
  assert.notEqual((await (await request('/__context', next)).json()).workspace, workspace);
});

test('sandbox routes always include chat and omit login', () => {
  assert.deepEqual(sandboxRoutes, { home: '/', editor: '/editor', chat: '/chat' });
});

test('anonymous sandbox always serves chat and requires visitor credentials', {
  skip: !process.env.TEST_SANDBOX, timeout: 20000,
}, async (t) => {
  const request = await start(t, ':memory:', ['--sandbox', '--static']);
  for (const path of ['/', '/editor', '/__workspace-template', '/wisp-module-worker.js', '/editor-assets/chat.js'])
    assert.equal((await request(path)).status, 200);
  for (const path of ['/chat', '/chat?overlay']) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /id="chat"/);
  }
  assert.equal((await request('/login')).status, 404);
  assert.equal((await (await request('/__source-mode')).json()).mode, 'indexeddb');
  const url = 'https://api.openai.com/v1';
  const status = await request('/__agent/credentials', '', JSON.stringify({action:'status',url}));
  assert.deepEqual(await status.json(), {connected:false});
  for (const path of ['/__agent', '/__agent/models']) {
    assert.equal((await request(path, '', JSON.stringify({url,model:'example'}))).status, 401);
  }
});
