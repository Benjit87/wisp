import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ModuleCompiler } from './compiler';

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
  const compiler = new ModuleCompiler(root);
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

test('browser source provider publishes atomic changes in isolated compiler workspaces', async () => {
  const { BrowserSourceProvider } = await import('./source-provider');
  const first = new BrowserSourceProvider();
  const second = new BrowserSourceProvider();
  const observed: string[] = [];
  first.watch(changes => observed.push(...changes.map(change => change.path)));
  const source = (label: string) => ({
    'home/index.tsx': "import { Label } from './Label'; export default function Home() { return <Label />; }",
    'home/Label.tsx': 'export function Label() { return <p>' + label + '</p>; }',
  });
  first.snapshot(source('First'), 1);
  second.snapshot(source('Second'), 1);
  const firstCompiler = new ModuleCompiler(first, '/__workspace-modules/first/', 'first/');
  const secondCompiler = new ModuleCompiler(second, '/__workspace-modules/second/', 'second/');
  const firstEntry = await firstCompiler.compile('home');
  const secondEntry = await secondCompiler.compile('home');
  assert.match(firstEntry!, /first\/home/);
  assert.match(secondEntry!, /second\/home/);
  assert.equal(firstCompiler.getOutput(secondEntry!), undefined);
  assert.match(firstCompiler.getOutput('/__workspace-modules/first/home/Label.tsx?v=1')!, /First/);
  assert.match(secondCompiler.getOutput('/__workspace-modules/second/home/Label.tsx?v=1')!, /Second/);
  assert.throws(() => first.apply([{ path: 'home/Label.tsx', type: 'delete' }], 3), /synchronization lost/);
  assert.equal(await first.exists('home/Label.tsx'), true);
  first.apply([{ path: 'home/Label.tsx', type: 'update', content: source('Edited')['home/Label.tsx'] }], 2);
  assert.equal(await firstCompiler.compile('home'), '/__workspace-modules/first/home/index.tsx?v=2');
  assert.match(firstCompiler.getOutput('/__workspace-modules/first/home/Label.tsx?v=2')!, /Edited/);
  assert.equal(await secondCompiler.compile('home'), undefined);
  assert.deepEqual(observed, ['home/index.tsx', 'home/Label.tsx', 'home/Label.tsx']);
});

test('filesystem provider writes, renames and deletes contained source files with conflict detection', async t => {
  const { FileSystemSourceProvider } = await import('./source-provider');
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
  const { configureLibraries } = await import('./shared');
  const { BrowserSourceProvider } = await import('./source-provider');
  configureLibraries({
    'test-library': { id: 'test-library', namespace: '__test_library', names: ['Button'], defaultExport: true, defaultProperty: true },
  });
  const provider = new BrowserSourceProvider();
  provider.snapshot({
    'home/index.tsx': "import Library, { Button } from 'test-library'; import * as Namespace from 'test-library'; export default function Home() { return <Button title={String(Library === Namespace)} />; }",
  }, 1);
  const compiler = new ModuleCompiler(provider);
  const entry = await compiler.compile('home');
  assert.match(compiler.getOutput(entry!)!, /\/__shared\/test-library\.js/);
  provider.apply([{ path: 'home/index.tsx', type: 'update', content: "import { Missing } from 'test-library'; export default function Home() { return <Missing />; }" }], 2);
  await assert.rejects(compiler.compile('home'), /Module does not export Missing/);
  assert.equal(compiler.getEntry('home'), entry);
});

test('page registry tracks source entry creation and deletion independently per workspace', async () => {
  const { discoverPageRoutes } = await import('../core/routes');
  const { BrowserSourceProvider } = await import('./source-provider');
  const provider = new BrowserSourceProvider();
  provider.snapshot({'home/index.tsx': '', 'draft/component.tsx': '', 'editor/index.tsx': ''}, 1);
  assert.deepEqual(discoverPageRoutes(await provider.listFiles('')), []);
  provider.apply([{type:'create', path:'dashboard/index.tsx', content:'export default function Dashboard() { return null; }'}], 2);
  assert.deepEqual(discoverPageRoutes(await provider.listFiles('')), [{name:'dashboard', route:'/dashboard'}]);
  provider.apply([{type:'delete', path:'dashboard/index.tsx'}], 3);
  assert.deepEqual(discoverPageRoutes(await provider.listFiles('')), []);
});
