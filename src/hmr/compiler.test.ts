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
