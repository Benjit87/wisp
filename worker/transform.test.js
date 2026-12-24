import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileBrowserPage } from '../src/hmr/workspaces.ts';
import { transformSource } from './transform.js';

test('Worker compiles TSX and CSS edits into versioned browser modules', async () => {
  const files = {
    'home/index.tsx': `import './style.css';
      type Props = { title: string };
      export default function Home({ title }: Props) { return <h1>{title}</h1>; }`,
    'home/style.css': 'h1 { color: red; }',
  };
  const compile = () => compileBrowserPage('home', files, 'test-core', transformSource);
  const first = await compile();
  assert.match(first.modules[first.entry], /__shared\/jsx-runtime.js\?v=test-core/);
  assert.match(first.modules[first.entry], /__wispRefresh.register/);
  assert.doesNotMatch(first.modules[first.entry], /type Props/);

  files['home/style.css'] = 'h1 { color: blue; }';
  const second = await compile();
  assert.notEqual(first.entry, second.entry);
  assert.ok(Object.values(second.modules).some(code => code.includes('color: blue')));
  files['home/index.tsx'] = 'export default function Home( {';
  await assert.rejects(compile(), /home\/index.tsx/);
});
