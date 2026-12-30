import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTheme, readThemes } from '../src/backend/compiler/theme';
import { resolveTheme, variables, wispTokens } from '../src/shared/design';
import { compileBrowserPage } from '../src/backend/compiler/workspaces';
import { SnapshotSourceProvider } from '../src/backend/storage/snapshot';
import { FileSystemSourceProvider } from '../src/backend/storage/file';
import { applySourceOperations, workingSources } from '../src/shared/source-operations';
import { pageSnapshot, replaceHome } from '../src/sandbox/local-storage';
import { compiledStatus } from '../src/shared/diagnostics';

const entry = 'export default function Home() { return null }';
const workspace =
  "export default {mode:'dark', colors:{primary:'#aabbee'},spacing:{medium:21}} satisfies PageTheme";
const local = "export default {mode:'system', colors:{primary:'#123456'}, motion:{fast:100}}";
const files = { 'home/index.tsx': entry, 'design/theme.ts': workspace, 'home/theme.ts': local };

test('token resolution merges individual keys independently of the Wisp palette', async () => {
  const layers = await readThemes(new SnapshotSourceProvider(files), 'home');
  assert.equal(layers.errors, undefined);
  const { tokens, dark } = resolveTheme(layers, false);
  assert.equal(dark, false);
  assert.equal(resolveTheme(layers, true).dark, true);
  assert.equal(tokens.colors.primary, '#123456');
  assert.equal(variables(tokens)['--wisp-page-spacing-medium'], '21px');
  assert.equal(variables(tokens)['--wisp-page-motion-fast'], '100ms');
  assert.equal(variables(tokens)['--wisp-page-typography-line-height'], '1.5');
  assert.notEqual(wispTokens(false).colors.primary, tokens.colors.primary);
  assert.equal(resolveTheme({ workspace: layers.workspace }, false).tokens.colors.primary, '#aabbee');
  assert.equal(resolveTheme({}, false).tokens.spacing.medium, 16);
});

test('theme input accepts literal data only and diagnoses invalid values', () => {
  for (const input of [
    "import x from 'x';export default {}",
    'export default {mode: getMode()}',
    'export default { ...other }',
    "export default {['mode']:'light'}",
    'export default {sizes:{unknown:20}}',
    "export default { colors:{text:'url(test)'} }",
    "export default {mode:'light', mode:'dark'}",
    'export default { radius:{large:-42} }',
    'export default {} satisfies Foo',
    'export default {__proto__:{}}',
  ])
    assert.throws(() => parseTheme(input));
});

test('compiled themes invalidate cached entries, report errors and recover without executing input', async () => {
  const compile = (source: string) =>
    compileBrowserPage('home', { ...files, 'home/theme.ts': source }, 'core');
  const original = await compile(local);
  const invalid = await compile('export default { colors:{primary: runMe()} }');
  assert.notEqual(original.entry, invalid.entry);
  assert.doesNotMatch(invalid.modules[invalid.entry!], /runMe/);
  assert.match(invalid.modules[invalid.entry!], /#aabbee/);
  const status = compiledStatus('revision', invalid.themeErrors);
  assert.equal(status.status, 'failed');
  assert.equal(status.diagnostics[0].path, 'home/theme.ts');
  assert.equal(status.diagnostics[0].line, 1);
  const fixed = await compile(local);
  assert.equal(fixed.entry, original.entry);
  assert.deepEqual(fixed.themeErrors, []);
  await assert.rejects(
    compileBrowserPage('home', { ...files, 'home/index.tsx': "import './theme';" + entry }, 'core'),
    /usePageTheme/,
  );
});

test('workspace theme survives Home reset and other design files stay outside the editor', () => {
  const withPrivate = { ...files, 'design/private.ts': 'private' };
  assert.deepEqual(workingSources(withPrivate), files);
  assert.deepEqual(pageSnapshot(withPrivate, 'home'), files);
  const reset = replaceHome({ 'home/index.tsx': entry, 'design/theme.ts': 'other' })(withPrivate);
  assert.equal(reset.files['design/theme.ts'], workspace);
  assert.equal(reset.files['home/theme.ts'], undefined);
  assert.equal(reset.files['design/private.ts'], 'private');
  assert.throws(() =>
    applySourceOperations(files, [{ type: 'renameFile', from: 'design/theme.ts', to: 'design/file.ts' }]),
  );
  assert.throws(() => new SnapshotSourceProvider(withPrivate));
});

test('filesystem mode permits exactly the shared theme and detects conflicting changes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'wisp-design-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const provider = new FileSystemSourceProvider(root);
  await provider.write('design/theme.ts', workspace, null);
  const snapshot = await provider.readHomeSources();
  assert.equal(snapshot['design/theme.ts'], workspace);
  await assert.rejects(provider.write('design/other.ts', local, null));
  await provider.write('design/theme.ts', local, workspace);
  await assert.rejects(
    provider.applyBatch([{ type: 'deleteFile', path: 'design/theme.ts' }], snapshot),
    /changed on disk/,
  );
});
