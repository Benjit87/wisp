import { signer } from '../src/backend/agent/state';
import { createHmac } from 'node:crypto';
import { sessionKey } from '../src/backend/auth/session';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { initializeDatabase, openDatabase } from '../src/backend/database/store';
import { development } from '../src/backend/auth/setup';
import { addUser, recover, isSuperuser, verifyUser } from '../src/backend/users/user';
import { sandboxRoutes } from '../src/sandbox/routes';
import { selfHostedRoutes } from '../src/frontend/router/routes';

async function start(t: TestContext, database: string, args: string[] = [], env: NodeJS.ProcessEnv = {}, onToken?: (token: string) => void) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/backend/server.ts', ...args], {
    env: {
      ...process.env,
      WISP_DEV_USERNAME: undefined, WISP_DEV_PASSWORD: undefined, WISP_DEV_AUTO_LOGIN: undefined,
      ...env,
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
      const token = String(data).match(/setup token: ([a-f0-9]{64})/);
      if (token) onToken?.(token[1]);
      const match = String(data).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
  });
  return (path: string, cookie = '', body?: string, context?:string) =>
    fetch(origin + path, {
      redirect: 'manual',
      method: body === undefined ? 'GET' : 'POST',
      body,
      headers: { origin, cookie, ...(context ? {'X-Wisp-Context':context} : {}), ...(path.startsWith('/__agent') ? {'Content-Type':'application/json'} : {}) },
    });
}

test('self-hosted routes, isolated revisions, sharing and revocation', { timeout: 30000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'wisp-session-'));
  const file = join(dir, 'test.sqlite');
  initializeDatabase(file);
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = openDatabase(file);
  const password = 'test-local-password';
  for (const name of ['alice', 'bob']) await addUser(db, name, password);
  db.close();
  const request = await start(t, file);
  for (const path of ['/', '/editor', '/chat', '/workspace-preview/', '/backoffice', '/admin', '/design-system']) {
    assert.equal((await request(path)).headers.get('location'), selfHostedRoutes.login);
  }
  assert.equal((await request('/login')).status, 200);
  assert.equal((await request('/login', '', 'name=alice&password=wrong')).status, 401);
  assert.equal((await request('/__remote-files')).status, 401);
  async function signIn(name: string) {
    const response = await request('/login', '', 'name=' + name + '&password=' + password);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), selfHostedRoutes.backoffice);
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
  const selected = (await (await request('/__context', next)).json()).workspace;
  assert.notEqual(selected, workspace);
  assert.equal((await request('/backoffice', next)).status, 200);
  assert.ok((await (await request('/', next)).text()).includes('data-workspace="' + selected + '"'));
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
  assert.equal((await request('/__health')).status, 404);
  const compile = await request('/__compile-page');
  assert.equal(compile.status, 405);
  assert.equal(compile.headers.get('Allow'), 'POST');
  assert.equal((await (await request('/__source-mode')).json()).mode, 'indexeddb');
  const url = 'https://api.openai.com/v1';
  const status = await request('/__agent/credentials', '', JSON.stringify({action:'status',url}));
  assert.deepEqual(await status.json(), {connected:false});
  for (const path of ['/__agent', '/__agent/models']) {
    assert.equal((await request(path, '', JSON.stringify({url,model:'example'}))).status, 401);
  }
});

test('first account, admin authorization, retired invitations and recovery', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wisp-setup-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.sqlite');
  initializeDatabase(file);
  let token = '';
  const request = await start(t, file, [], {}, value => { token = value; });
  const credentials = 'name=first&password=example-password';
  assert.equal((await request('/')).headers.get('location'), '/setup');
  assert.equal((await request('/setup', '', credentials)).status, 403);
  assert.ok(token);
  const signup = (name: string) => request('/setup', '', 'token=' + token + '&name=' + name + '&password=example-password');
  const results = await Promise.all([signup('first'), signup('second')]);
  assert.equal(results.filter(r => r.status === 303).length, 1);
  assert.equal((await signup('late')).status, 404);
  const db = openDatabase(file);
  t.after(() => db.close());
  const users = db.prepare('SELECT name FROM users').all();
  assert.equal(users.length, 1);
  const login = async (name: string) => (await request('/login', '', 'name=' + name + '&password=example-password'))
    .headers.get('set-cookie')!.split(';')[0];
  const admin = await login(String(users[0].name));
  function checkHeader(html: string) {
    assert.match(html, /href="\/backoffice"/);
    assert.match(html, /action="\/__logout"/);
    assert.doesNotMatch(html, /core\.js|workspace-menu|__select|__create|__member/);
  }
  function cardLinks(html: string) {
    return Array.from(html.matchAll(/<a class="card" href="([^"]+)">[\s\S]*?<h2>([^<]+)<\/h2>/g),
      ([, href, title]) => [href, title]);
  }
  const tools = [['/editor', 'Editor'], ['/chat', 'Chat'], ['/design-system', 'Design System'], ['/backoffice/pages','Pages']];
  const panel = await (await request('/backoffice', admin)).text();
  checkHeader(panel);
  assert.deepEqual(cardLinks(panel), [...tools, ['/admin', 'Admin']]);
  assert.equal(panel.match(/href="\/admin"/g)?.length, 1);
  assert.match(panel, /href="\/">Open Home/);
  assert.doesNotMatch(await (await request('/', admin)).text(), /workspace-menu|__logout|Manage accounts/);
  checkHeader(await (await request('/admin', admin)).text());
  const invalid = await request('/admin', admin, 'name=invalid');
  assert.equal(invalid.status, 400);
  checkHeader(await invalid.text());
  assert.match(panel, /<h1>Backoffice<\/h1>/);
  assert.doesNotMatch(panel + await (await request('/admin', admin)).text(), /invit/i);
  assert.equal((await request('/workspace', admin)).status, 404);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='invitations'").get(), undefined);
  // Simulate a database upgraded with an outstanding, unexpired link.
  db.exec('CREATE TABLE invitations(digest TEXT PRIMARY KEY, expires INTEGER NOT NULL)');
  const tokenValue = 'a'.repeat(64);
  db.prepare('INSERT INTO invitations VALUES(?,?)').run(sessionKey(tokenValue), Date.now() + 86400000);
  assert.equal((await request('/invite')).status, 404);
  const details = 'name=guest&password=example-password';
  assert.equal((await request('/invite', '', details + '&token=' + tokenValue)).status, 404);
  assert.equal((await request('/admin', admin, 'action=invite&' + details)).status, 400);
  const created = await request('/admin', admin, details + '&role=superuser');
  assert.equal(created.status, 200);
  checkHeader(await created.text());
  const guest = await login('guest');
  const regular = await (await request('/backoffice', guest)).text();
  checkHeader(regular);
  const design = await (await request('/design-system', guest)).text();
  checkHeader(design);
  assert.match(design, /design-reference/);
  assert.ok((await (await request('/__design', guest)).json()).libraries.includes('antd'));
  assert.equal((await request('/__design')).status, 401);
  async function saveTheme(content: string, type = 'writeFile') {
    const sources = await request('/__remote-files', guest);
    const response = await request('/__remote-batch', guest, JSON.stringify({
      revision: sources.headers.get('x-revision'), changes:[{type, path:'design/theme.ts', content}]
    }));
    assert.equal(response.status,200);
    return (await request('/__remote-diagnostics',guest)).json();
  }
  const valid = await saveTheme("export default {colors:{primary:'#123456'}} satisfies PageTheme", 'createFile');
  assert.equal(valid.status,'succeeded');
  assert.equal((await (await request('/__design',guest)).json()).layers.workspace.colors.primary,'#123456');
  assert.deepEqual((await (await request('/__design',admin)).json()).layers,{});
  const broken = await saveTheme("export default {colors:{primary:42}}");
  assert.equal(broken.status,'failed');
  assert.equal(broken.diagnostics[0].path,'design/theme.ts');
  assert.ok((await (await request('/__page/home',guest)).json()).url);
  assert.equal((await saveTheme('export default {}')).status,'succeeded');
  assert.deepEqual(cardLinks(regular), tools);
  for (const [path] of tools) assert.equal((await request(path, guest)).status, 200);
  assert.match(regular, /href="\/">Open Home/);
  assert.doesNotMatch(regular, /\/admin|<h2>Admin/);
  for (const body of [undefined, 'action=invite', 'name=blocked&password=example-password']) {
    const denied = await request('/admin', guest, body);
    assert.equal(denied.status, 403);
    const html = await denied.text();
    checkHeader(html);
    assert.match(html, /Access Denied/);
  }
  assert.equal(db.prepare('SELECT * FROM invitations').all().length, 1);
  assert.equal(db.prepare("SELECT 1 FROM users WHERE name='blocked'").get(), undefined);
  assert.equal((await request('/admin', admin, 'name=other&password=example-password')).status, 200);
  await recover(db, 'guest', 'changed-password');
  assert.equal((await request('/__context', guest)).status, 401);
  await recover(db, 'guest');
  assert.ok(isSuperuser(db, (await verifyUser(db, 'guest', 'changed-password'))!));
});

test('development seeding, local automatic login and production guards', async t => {
  const env = { npm_lifecycle_event: 'dev', NODE_ENV: 'development', WISP_DEV_USERNAME: 'local',
    WISP_DEV_PASSWORD: 'example-password', WISP_DEV_AUTO_LOGIN: 'true' };
  assert.throws(() => development({ ...env, npm_lifecycle_event: 'start' }));
  assert.throws(() => development({ ...env, NODE_ENV: 'production' }));
  assert.throws(() => development({ ...env, WISP_DEV_PASSWORD: undefined }));
  const dir = await mkdtemp(join(tmpdir(), 'wisp-dev-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.sqlite');
  initializeDatabase(file);
  const request = await start(t, file, [], env);
  const auto = await request('/');
  assert.equal(auto.headers.get('location'), '/backoffice');
  const cookie = auto.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await request('/backoffice', cookie)).status, 200);
  assert.equal((await request('/', cookie)).status, 200);
  assert.equal((await request('/__logout', cookie, '')).headers.get('location'), '/login');
  assert.equal((await request('/login')).status, 200);
  const manual = await start(t, file, [], { ...env, WISP_DEV_AUTO_LOGIN: 'false' });
  assert.equal((await manual('/')).headers.get('location'), '/login');
  const changed = await start(t, file, [], { ...env, WISP_DEV_PASSWORD: 'different-password' });
  assert.equal((await changed('/')).headers.get('location'), '/login');
});

test('Backoffice page lifecycle, scoped editing, records and private overlay history', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'wisp-pages-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'pages.sqlite');
  initializeDatabase(file);
  const db = openDatabase(file);
  t.after(() => db.close());
  for (const name of ['amy', 'ben']) await addUser(db, name, 'example-password');
  const request = await start(t, file, [], { WISP_AGENT_SECRET: 'test-history' });
  const login = async (name: string) =>
    (await request('/login', '', 'name=' + name + '&password=example-password')).headers
      .get('set-cookie')!
      .split(';')[0];
  const amy = await login('amy'),
    ben = await login('ben');
  const document = async (path: string, cookie = amy) => {
    const response = await request(path, cookie);
    assert.equal(response.status, 200);
    const html = await response.text();
    return {
      context: html.match(/data-context="([^"]+)"/)![1],
      id: html.match(/data-page="([^"]+)"/)?.[1] ?? '',
    };
  };
  const home = await document('/page/home');
  assert.equal((await document('/')).id, home.id);
  const panel = await document('/backoffice/pages');
  const manage = (data: string) => request('/backoffice/pages', amy, 'context=' + panel.context + '&' + data);
  for (const slug of ['Bad', 'a--b', 'a_b', '-a', 'b-', 'a/b', 'home'])
    assert.equal((await manage('action=create&slug=' + slug)).status, 400);
  assert.equal((await manage('action=delete&id=' + home.id + '&original=home&confirm=home')).status, 400);
  assert.equal((await manage('action=create&slug=shop-1')).headers.get('location'), '/page/shop-1');
  const shop = await document('/page/shop-1');
  assert.notEqual(shop.id, home.id);
  assert.equal((await request('/page/shop-1/cart', amy)).status, 404);
  assert.equal((await request('/page/shop-1', ben)).status, 404);
  const chat = await document('/chat?overlay&page=' + shop.id);
  const files = await request('/__remote-files', amy, undefined, chat.context);
  assert.match((await files.json())['home/index.tsx'], /return null/);
  const batch = (path: string) =>
    request(
      '/__remote-batch',
      amy,
      JSON.stringify({
        revision: files.headers.get('x-revision'),
        changes: [{ type: 'writeFile', path, content: 'export default function Shop(){return "Only shop"}' }],
      }),
      chat.context,
    );
  assert.equal((await batch('design/theme.ts')).status, 403);
  assert.equal((await batch('home/index.tsx')).status, 200);
  assert.doesNotMatch((await (await request('/__remote-files', amy)).json())['home/index.tsx'], /Only shop/);
  assert.equal(
    (await request('/__remote-files', amy, undefined, chat.context.replace(shop.id, home.id))).status,
    409,
  );
  const record = (scope: string, context: string, cookie = amy, value?: number) =>
    request(
      '/__records',
      cookie,
      JSON.stringify({ scope, key: 'count', action: value === undefined ? 'get' : 'set', value }),
      context,
    );
  assert.equal((await record('private', chat.context)).status, 403);
  for (const scope of ['private', 'shared'])
    assert.equal((await record(scope, shop.context, amy, 7)).status, 200);
  const user = db.prepare("SELECT id FROM users WHERE name='amy'").get()!.id;
  const secret = createHmac('sha256', 'test-history')
    .update('history:' + user + home.id + shop.id)
    .digest('hex');
  const state = await (
    await signer(secret)
  ).seal({ version: 1, messages: [], usage: { input: 0, output: 0, cost: 0 } });
  const save = () =>
    request(
      '/__history',
      amy,
      JSON.stringify({ version: 0, items: [{ kind: 'user', text: 'private' }], state }),
      chat.context,
    );
  assert.equal((await save()).status, 200);
  assert.equal((await save()).status, 409);
  await request('/__member', amy, 'workspace=' + home.id + '&name=ben&role=read');
  await request('/__select', ben, 'workspace=' + home.id);
  const visitor = await document('/page/shop-1', ben);
  assert.equal(await (await record('private', visitor.context, ben)).json(), null);
  assert.equal(await (await record('shared', visitor.context, ben)).json(), 7);
  const other = await document('/chat?overlay&page=' + shop.id, ben);
  assert.deepEqual((await (await request('/__history', ben, undefined, other.context)).json()).items, []);
  const target = '&id=' + shop.id + '&original=shop-1';
  assert.equal((await manage('action=duplicate&slug=copy' + target)).status, 303);
  const copy = await document('/page/copy');
  assert.equal(await (await record('shared', copy.context)).json(), null);
  assert.equal((await manage('action=rename&slug=new' + target)).status, 303);
  assert.equal((await request('/page/shop-1', amy)).status, 404);
  assert.equal((await manage('action=rename&original=new&id=' + shop.id + '&slug=shop-1')).status, 303);
  assert.equal((await document('/page/shop-1')).id, shop.id);
  assert.equal((await manage('action=rename&slug=new' + target)).status, 303);
  assert.equal((await manage('action=create&slug=shop-1')).status, 303);
  const fresh = await document('/page/shop-1');
  assert.notEqual(fresh.id, shop.id);
  assert.equal(await (await record('private', fresh.context)).json(), null);
  assert.equal((await manage('action=create&slug=shop-1')).status, 400);
  assert.equal((await manage('action=rename&slug=shop-1&original=new&id=' + shop.id)).status, 400);
  const again = await login('amy');
  const renamed = await document('/page/new', again);
  assert.equal(renamed.id, shop.id);
  assert.equal(await (await record('private', renamed.context, again)).json(), 7);
  const restored = await document('/chat?overlay&page=' + shop.id, again);
  assert.equal(
    (await (await request('/__history', again, undefined, restored.context)).json()).items[0].text,
    'private',
  );
  const del = 'action=delete&original=new&id=' + shop.id;
  assert.equal((await manage(del)).status, 400);
  assert.equal((await manage(del + '&confirm=new')).status, 303);
  assert.equal((await request('/page/new', amy)).status, 404);
  assert.equal((await manage('action=duplicate&slug=new&original=shop-1&id=' + fresh.id)).status, 303);
  const replacement = await document('/page/new');
  assert.notEqual(replacement.id, shop.id);
  assert.notEqual(replacement.id, fresh.id);
  assert.equal(await (await record('shared', replacement.context)).json(), null);
  const overlay = await document('/chat?overlay&page=' + replacement.id);
  assert.deepEqual((await (await request('/__history', amy, undefined, overlay.context)).json()).items, []);
  assert.equal((await save()).status, 409);
  assert.equal((await record('private', shop.context, amy, 99)).status, 409);
  assert.equal(await (await record('private', replacement.context)).json(), null);
  assert.equal((await manage(del + '&confirm=new')).status, 400);
  assert.equal((await document('/page/new')).id, replacement.id);
  assert.equal((await request('/__remote-files', amy, undefined, chat.context)).status, 409);
  for (const table of ['page_records', 'page_history'])
    assert.equal(db.prepare('SELECT 1 FROM ' + table + ' WHERE page=?').get(shop.id), undefined);
  assert.match(
    (await (await request('/__remote-files', amy, undefined, copy.context)).json())['home/index.tsx'],
    /Only shop/,
  );
});
