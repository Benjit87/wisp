import { FileSystemSourceProvider } from '../src/backend/hmr/source-provider';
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
  await provider.write('home/index.tsx', 'first', null);
  assert.equal(await provider.readFile('home/index.tsx'), 'first');
  await assert.rejects(provider.write('home/index.tsx', 'stale', null), /changed on disk/);
  await provider.write('home/index.tsx', 'second', 'first');
  await provider.rename('home/index.tsx', 'home/renamed.tsx', 'second');
  assert.deepEqual(await provider.listFiles(''), ['home/renamed.tsx']);
  await assert.rejects(provider.write('../outside.tsx', 'bad', null), /Invalid workspace source path/);
  await provider.remove('home/renamed.tsx', 'second');
  assert.equal(await provider.exists('home/renamed.tsx'), false);
});

test('compiler resolves registered library exports and rejects unknown exports', async () => {
  const { configureLibraries } = await import('../src/backend/compiler/module-registry');
  const { BrowserSourceProvider } = await import('../src/backend/hmr/source-provider');
  configureLibraries({
    'test-library': { id: 'test-library', namespace: '__test_library', names: ['Button'], defaultExport: true, defaultProperty: true },
  });
  const provider = new BrowserSourceProvider({
    'home/index.tsx': "import Library, { Button } from 'test-library'; import * as Namespace from 'test-library'; export default function Home() { return <Button title={String(Library === Namespace)} />; }",
  });
  const compiler = new ModuleCompiler(provider);
  const entry = await compiler.compile('home');
  assert.match(compiler.getOutput(entry!)!, /\/__shared\/test-library\.js/);
  const bad = new ModuleCompiler(new BrowserSourceProvider({'home/index.tsx': "import { Missing } from 'test-library'; export default function Home() { return <Missing />; }"}));
  await assert.rejects(bad.compile('home'), /Module does not export Missing/);
  assert.equal(compiler.getEntry('home'), entry);
});

test('page registry exposes only Home and protects its entry', async () => {
  const { discoverPageRoutes, isPageName } = await import('../src/shared/routes');
  const { assertHomeFile } = await import('../src/shared/page-source');
  assert.equal(isPageName('home'), true);
  for (const name of ['', 'tables', 'backoffice', 'editor', '../escape']) assert.equal(isPageName(name), false);
  assert.deepEqual(discoverPageRoutes(['home/index.tsx', 'tables/index.tsx']), [{name:'home', route:'/'}]);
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
