import { FileSystemSourceProvider } from '../src/backend/storage/file';
import { SnapshotSourceProvider } from '../src/backend/storage/snapshot';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ModuleCompiler } from '../src/backend/compiler/compiler';

test('ModuleCompiler compiles a page and publishes consistent hot reload revisions', async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'wisp-compiler-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const page = path.join(root, 'home');
  await mkdir(page);

  await writeFile(path.join(page, 'index.tsx'), `
    import { useState } from 'react';
    import { Button } from '@core';
    import { CounterLabel } from './CounterLabel';
    import { step } from './constants';

    export default function Home() {
      const [count, setCount] = useState<number>(0);
      return <Button onClick={() => setCount(count + step)}>
        <CounterLabel count={count} />
      </Button>;
    }
  `);
  const labelFile = path.join(page, 'CounterLabel.tsx');
  const labelSource = `export function CounterLabel({ count }: { count: number }) {
    return <span>Count: {count}</span>;
  }`;
  await writeFile(labelFile, labelSource);
  await writeFile(path.join(page, 'constants.ts'), 'export const step: number = 1;');

  // Initial compilation converts TSX to ESM and rewrites imports to browser URLs.
  const compiler = new ModuleCompiler(new FileSystemSourceProvider(root));
  const firstEntry = await compiler.compile('home');
  assert.equal(firstEntry, '/__modules/home/index.tsx?v=1');
  const firstOutput = compiler.getOutput(firstEntry)!;

  assert.match(firstOutput, /from ["']\/__shared\/react\.js["']/);
  assert.match(firstOutput, /from ["']\/__shared\/core\.js["']/);
  assert.match(firstOutput, /from ["']\/__shared\/jsx-runtime\.js["']/);
  assert.match(firstOutput, /\/__modules\/home\/CounterLabel\.tsx\?v=1/);
  assert.match(firstOutput, /\/__modules\/home\/constants\.ts\?v=1/);
  assert.match(firstOutput, /\$RefreshReg\$/);
  assert.match(firstOutput, /sourceMappingURL=data:/);
  assert.doesNotMatch(firstOutput, /useState<number>/);

  // With identical source, no new revision is created.
  assert.equal(await compiler.compile('home'), undefined);
  assert.equal(compiler.getEntry('home'), firstEntry);

  // Editing a child module publishes it and its importing page at a new revision.
  await writeFile(labelFile, labelSource.replace('Count:', 'Updated count:'));
  const secondEntry = await compiler.compile('home');
  assert.equal(secondEntry, '/__modules/home/index.tsx?v=2');
  const secondOutput = compiler.getOutput(secondEntry)!;
  assert.match(secondOutput, /\/__modules\/home\/CounterLabel\.tsx\?v=2/);
  assert.match(secondOutput, /\/__modules\/home\/constants\.ts\?v=1/);
  assert.match(compiler.getOutput('/__modules/home/CounterLabel.tsx?v=2')!, /Updated count:/);
  assert.equal(compiler.getOutput(firstEntry), firstOutput);

  // Failed imports and invalid syntax leave the last successful page available.
  await writeFile(labelFile, `import { Missing } from '@core'; export const CounterLabel = Missing;`);
  await assert.rejects(compiler.compile('home'), /Module does not export Missing/);
  await writeFile(labelFile, 'export function CounterLabel( {');
  await assert.rejects(compiler.compile('home'), /CounterLabel\.tsx:\d+:\d+/);
  assert.equal(compiler.getEntry('home'), secondEntry);
  assert.equal(compiler.getOutput(secondEntry), secondOutput);

  // A valid fix publishes the next revision; failed compilations consumed none.
  await writeFile(labelFile, labelSource);
  assert.equal(await compiler.compile('home'), '/__modules/home/index.tsx?v=3');
  assert.match(compiler.getOutput('/__modules/home/CounterLabel.tsx?v=3')!, /Count:/);
});

test('stateless browser compilation returns stable module revisions for unchanged dependencies', async () => {
  const { compileBrowserPage } = await import('../src/backend/compiler/workspaces');
  const source = (label: string) => ({
    'home/index.tsx': "import { Label } from './Label'; import { x } from './constant'; export default function Dashboard() { return <Label count={x} />; }",
    'home/Label.tsx': 'export function Label({count}: {count:number}) { return <p>' + label + ' {count}</p>; }',
    'home/constant.ts': 'export const x = 1;',
  });
  const first = await compileBrowserPage('home', source('First'), 'core-a');
  const second = await compileBrowserPage('home', source('Second'), 'core-a');
  assert.notEqual(first.entry, second.entry);
  const constant = (result: typeof first) => Object.keys(result.modules).find(url => url.includes('/constant.ts?'));
  assert.equal(constant(first), constant(second));
  assert.match(first.modules[first.entry!], /__local-modules\/home\/Label/);
  assert.match(second.modules[second.entry!], /__shared\/jsx-runtime.js\?v=core-a/);
  assert.deepEqual(await compileBrowserPage('home', source('First'), 'core-a'), first);
  await assert.rejects(compileBrowserPage('home', {...source('First'), 'other/index.tsx': ''}, 'core-a'), /escapes requested page/);
  await assert.rejects(compileBrowserPage('other', {'other/index.tsx': ''}, 'core-a'), /Invalid page name/);
});

test('filesystem provider writes, renames and deletes contained source files with conflict detection', async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'wisp-source-')));
  t.after(() => rm(root, {recursive: true, force: true}));
  const provider = new FileSystemSourceProvider(root);
  await provider.write('home/child.tsx', 'first', null);
  assert.equal(await provider.readFile('home/child.tsx'), 'first');
  await assert.rejects(provider.write('home/child.tsx', 'stale', null), /changed on disk/);
  await provider.write('home/child.tsx', 'second', 'first');
  await provider.rename('home/child.tsx', 'home/renamed.tsx', 'second');
  assert.deepEqual(await provider.listFiles(''), ['home/renamed.tsx']);
  await assert.rejects(provider.write('../outside.tsx', 'bad', null), /Invalid workspace source path/);
  await provider.remove('home/renamed.tsx', 'second');
  assert.equal(await provider.exists('home/renamed.tsx'), false);
});

test('compiler resolves registered library exports and rejects unknown exports', async () => {
  const { configureLibraries } = await import('../src/backend/compiler/module-registry');
  configureLibraries({
    'test-library': { id: 'test-library', namespace: '__test_library', names: ['Button'], defaultExport: true, defaultProperty: true },
  });
  const provider = new SnapshotSourceProvider({
    'home/index.tsx': "import Library, { Button } from 'test-library'; import * as Namespace from 'test-library'; export default function Home() { return <Button title={String(Library === Namespace)} />; }",
  });
  const compiler = new ModuleCompiler(provider);
  const entry = await compiler.compile('home');
  assert.match(compiler.getOutput(entry!)!, /\/__shared\/test-library\.js/);
  const bad = new ModuleCompiler(new SnapshotSourceProvider({'home/index.tsx': "import { Missing } from 'test-library'; export default function Home() { return <Missing />; }"}));
  await assert.rejects(bad.compile('home'), /Module does not export Missing/);
  assert.equal(compiler.getEntry('home'), entry);
});

test('Home and its preview share a registry without a fallback for unknown paths', async () => {
  const { resolvePageRoute } = await import('../src/frontend/router/resolve');
  const { discoverPageRoutes } = await import('../src/shared/pages/registry');
  const pages = discoverPageRoutes(['home/index.tsx', 'about/index.tsx']);
  for (const path of ['/', '/workspace-preview', '/workspace-preview/']) {
    assert.equal(resolvePageRoute(path, undefined), undefined);
    assert.equal(resolvePageRoute(path, pages), 'home');
    assert.equal(resolvePageRoute(path, []), null);
  }
  for (const path of ['/about', '/home', '/editor', '/chat', '/workspace-preview/about', '/workspace-preview-extra']) {
    assert.equal(resolvePageRoute(path, pages), null);
    assert.equal(resolvePageRoute(path, undefined), null);
  }
});

test('page registry exposes only Home and protects its entry', async () => {
  const { discoverPageRoutes, isPageName } = await import('../src/shared/pages/registry');
  const { assertHomeFile } = await import('../src/shared/pages/page');
  assert.equal(isPageName('home'), true);
  for (const name of ['', 'tables', 'backoffice', 'editor', '../escape']) assert.equal(isPageName(name), false);
  assert.deepEqual(discoverPageRoutes(['home/index.tsx', 'tables/index.tsx']), [{name:'home'}]);
  assert.deepEqual(discoverPageRoutes(['tables/index.tsx']), []);
  assert.doesNotThrow(() => assertHomeFile('home/index.tsx', 'write'));
  assert.doesNotThrow(() => assertHomeFile('home/component.tsx', 'delete'));
  assert.throws(() => assertHomeFile('home/index.tsx', 'delete'), /cannot be deleted or renamed/);
  assert.throws(() => assertHomeFile('home/index.tsx', 'rename'), /cannot be deleted or renamed/);
  assert.throws(() => assertHomeFile('tables/index.tsx', 'write'), /Only files within home/);
  assert.throws(() => assertHomeFile('home/../tables/index.tsx', 'write'), /Only files within home/);
});

test('Shared compiler compiles TSX and CSS edits into versioned browser modules', async () => {
  const { compileBrowserPage } = await import('../src/backend/compiler/workspaces');
  const files = {
    'home/index.tsx': `import './style.css';
      type Props = { title: string };
      export default function Home({ title }: Props) { return <h1>{title}</h1>; }`,
    'home/style.css': 'h1 { color: red; }',
  };
  const compile = () => compileBrowserPage('home', files, 'test-core');
  const first = await compile();
  assert.match(first.modules[first.entry!], /__shared\/jsx-runtime.js\?v=test-core/);
  assert.match(first.modules[first.entry!], /__wispRefresh.register/);
  assert.doesNotMatch(first.modules[first.entry!], /type Props/);

  files['home/style.css'] = 'h1 { color: blue; }';
  const second = await compile();
  assert.notEqual(first.entry, second.entry);
  assert.ok(Object.values(second.modules).some(code => code.includes('color: blue')));
  files['home/index.tsx'] = 'export default function Home( {';
  await assert.rejects(compile(), /home\/index.tsx/);
});

test('snapshot storage isolates each page and does not observe later edits', async () => {
  const files = { 'home/index.tsx': 'original', 'home/lib/empty.ts': '' };
  const snapshot = new SnapshotSourceProvider(files);
  files['home/index.tsx'] = 'changed';
  assert.equal(await snapshot.readFile('home/index.tsx'), 'original');
  assert.equal(await snapshot.readFile('home/lib/empty.ts'), '');
  assert.deepEqual(await snapshot.listFiles('home/lib'), ['home/lib/empty.ts']);
  assert.equal(await snapshot.exists('home/missing.ts'), false);
  await assert.rejects(snapshot.readFile('home/missing.ts'), /not found/);
  await assert.rejects(snapshot.listFiles('../home'), /Invalid workspace/);
  assert.throws(() => new SnapshotSourceProvider({'other/index.tsx': ''}), /escapes requested page/);
  assert.throws(() => new SnapshotSourceProvider({'home/../file.ts': ''}), /Invalid workspace/);
});

test('both editor workspaces validate direct reads before accessing cached files', async () => {
  const { SandboxWorkspace } = await import('../src/sandbox/workspace');
  const { FilesystemWorkspace } = await import('../src/frontend/editor/workspace');
  const noop = () => {};
  for (const workspace of [new SandboxWorkspace(noop), new FilesystemWorkspace(noop, noop)]) {
    assert.throws(() => workspace.readFile('other/secret.ts'), {code: 'INVALID_PATH'});
    assert.throws(() => workspace.readFile('home/../other.ts'), {code: 'INVALID_PATH'});
    assert.throws(() => workspace.readFile('home/missing.ts'), {code: 'NOT_FOUND'});
  }
});

test('Home reset restores the template and preserves unrelated local files', async () => {
  const { replaceHome } = await import('../src/sandbox/local-storage');
  const reset = replaceHome({'home/index.tsx': 'starter', 'home/style.css': ''});
  const latest = {'other/data.ts': 'keep', 'home/index.tsx': 'edited', 'home/extra.ts': 'remove'};
  assert.deepEqual(reset(latest), {
    files: {'other/data.ts': 'keep', 'home/index.tsx': 'starter', 'home/style.css': ''},
    changedPaths: ['home/extra.ts', 'home/index.tsx', 'home/style.css'],
  });
  assert.equal(latest['home/index.tsx'], 'edited');
});

test('failed batch restores only completed writes that still match its output', async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'wisp-rollback-')));
  t.after(() => rm(root, {recursive: true, force: true}));
  const provider = new FileSystemSourceProvider(root);
  const files = ['home/a.ts', 'home/b.ts', 'home/c.ts'];
  for (const file of files) await provider.write(file, 'before', null);
  const expected = await provider.readHomeSources();
  const write = provider.write.bind(provider);
  t.mock.method(provider, 'write', async (file: string, content: string, previous: string | null) => {
    if (file === 'home/c.ts') {
      await writeFile(path.join(root, 'home/b.ts'), 'external');
      await writeFile(path.join(root, 'home/c.ts'), 'external');
    }
    await write(file, content, previous);
  });
  await assert.rejects(provider.applyBatch(files.map(path => ({
    type: 'writeFile', path, content: 'batch',
  })), expected), {code: 'CONFLICT'});
  assert.deepEqual(await provider.readHomeSources(), {
    'home/a.ts': 'before', 'home/b.ts': 'external', 'home/c.ts': 'external',
  });
});

test('filesystem writes are scoped to Home and protect the required entry', async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'wisp-home-')));
  t.after(() => rm(root, {recursive: true, force: true}));
  const provider = new FileSystemSourceProvider(root);
  await provider.write('home/index.tsx', 'entry', null);
  await assert.rejects(provider.write('other/file.ts', 'bad', null), /within home/);
  await assert.rejects(provider.remove('home/index.tsx', 'entry'), /cannot be deleted/);
  await assert.rejects(provider.rename('home/index.tsx', 'home/new.tsx', 'entry'), /cannot be deleted/);
  assert.equal(await provider.readFile('home/index.tsx'), 'entry');
});

test('a failed initial batch restores an empty workspace and permits a retry', async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'wisp-initial-')));
  t.after(() => rm(root, {recursive: true, force: true}));
  const provider = new FileSystemSourceProvider(root);
  const entry = {type: 'createFile', path: 'home/index.tsx', content: 'starter'} as const;
  const write = provider.write.bind(provider);
  t.mock.method(provider, 'write', async (file: string, content: string, expected: string | null) => {
    if (file === 'home/style.css') throw new Error('Disk write failed');
    await write(file, content, expected);
  });
  await assert.rejects(provider.applyBatch([
    entry, {type: 'createFile', path: 'home/style.css', content: ''},
  ], {}), /Disk write failed/);
  assert.deepEqual(await provider.readHomeSources(), {});
  const result = await provider.applyBatch([entry], {});
  assert.deepEqual(result.files, {'home/index.tsx': 'starter'});
});
