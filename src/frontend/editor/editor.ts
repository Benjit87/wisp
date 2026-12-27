import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import 'monaco-editor/esm/vs/language/typescript/monaco.contribution';
import 'monaco-editor/esm/vs/language/css/monaco.contribution';
import './editor.css';
import { HOME_ENTRY } from '../../shared/page-source';
import { bindEditorWorkspace, editorAPI, type EditorResult } from './editor-api';
import { registerWebMCP } from '../webmcp/service';
import { BrowserWorkspace, FilesystemWorkspace, type EditorWorkspace } from './workspace';

(globalThis as typeof globalThis & { MonacoEnvironment: { getWorker: (_: string, label: string) => Worker } }).MonacoEnvironment = {
  getWorker: (_, label) => new Worker('/editor-assets/' + (label === 'typescript' || label === 'javascript' ? 'ts.worker.js' : label === 'css' ? 'css.worker.js' : 'editor.worker.js'), { type: 'module' }),
};

const defaults = monaco.languages.typescript.typescriptDefaults;
defaults.setCompilerOptions({
  target: monaco.languages.typescript.ScriptTarget.ESNext,
  module: monaco.languages.typescript.ModuleKind.ESNext,
  moduleResolution: monaco.languages.typescript.ModuleResolutionKind.NodeJs,
  jsx: monaco.languages.typescript.JsxEmit.ReactJSX,
  allowNonTsExtensions: true,
  allowJs: true,
  esModuleInterop: true,
  strict: true,
  skipLibCheck: true,
});
defaults.addExtraLib('declare module "@core" { export const Button: import("react").ComponentType<import("react").ComponentProps<"button">>; export const editorAPI: typeof import("./wisp/frontend/editor/editor-api").editorAPI; export const executeEditorTool: typeof import("./wisp/frontend/editor/editor-tools").executeEditorTool; }', 'file:///core.d.ts');
for (const [asset, target] of [
  ['react.d.ts', 'file:///node_modules/@types/react/index.d.ts'],
  ['global.d.ts', 'file:///node_modules/@types/react/global.d.ts'],
  ['jsx-runtime.d.ts', 'file:///node_modules/@types/react/jsx-runtime.d.ts'],
  ['csstype.d.ts', 'file:///node_modules/csstype/index.d.ts'],
]) {
  void fetch('/editor-assets/types/' + asset).then(response => response.text()).then(source => defaults.addExtraLib(source, target));
}

void fetch('/editor-assets/api-types.json')
  .then(response => response.json() as Promise<Record<string, string>>)
  .then(declarations => {
    for (const [file, source] of Object.entries(declarations)) defaults.addExtraLib(source, file);
  })
  .catch(error => console.error('Could not load editor API types', error));

void fetch('/editor-assets/library-types.json')
  .then(response => response.json() as Promise<Record<string, string>>)
  .then(declarations => {
    for (const [file, source] of Object.entries(declarations)) defaults.addExtraLib(source, file);
  })
  .catch(error => console.error('Could not load shared library types', error));

const root = document.getElementById('editor-root')!;
root.innerHTML = `<header><strong>Wisp Editor</strong><span id="status" role="status">Opening workspace…</span><a href="/">Home</a></header>
<div class="workspace"><aside><div class="files-heading"><strong>Files</strong></div><div class="file-actions"><button id="create" disabled>New File</button></div><div id="files"></div></aside>
<section class="source"><div class="toolbar"><span id="filename">Select a file</span><button id="resolve">Resolve conflict</button><button id="rename" disabled>Rename</button><button id="delete" disabled>Delete</button></div><div id="code"></div></section>
<section class="preview"><div class="toolbar">Live preview</div><iframe title="Live page preview" src="about:blank"></iframe></section></div>`;
const status = document.getElementById('status')!;
const files = document.getElementById('files')!;
const configuration = await fetch('/__source-mode').then(response => response.json());
const filesystem = configuration.mode === 'filesystem';
const onStatus = (message: string) => { status.textContent = message; };
const workspace: EditorWorkspace = filesystem ? new FilesystemWorkspace(onStatus, syncModels) : new BrowserWorkspace(onStatus, undefined, syncModels);
let updatingModels = false;
const conflicts = new Set<string>();
const pendingModelWrites = new Map<string, number>();
const editor = monaco.editor.create(document.getElementById('code')!, { theme: 'vs-dark', automaticLayout: true, minimap: { enabled: false }, fontSize: 14 });
let active: string | undefined;
const models = new Map<string, monaco.editor.ITextModel>();
const language = (file: string) => file.endsWith('.css') ? 'css' : /\.jsx?$/.test(file) ? 'javascript' : 'typescript';

function unwrap<T>(result: EditorResult<T>): T {
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}

function renderFiles() {
  files.replaceChildren();
  const canModify = !!active && active !== HOME_ENTRY;
  (document.getElementById('rename') as HTMLButtonElement).disabled = !canModify;
  (document.getElementById('delete') as HTMLButtonElement).disabled = !canModify;
  for (const file of workspace.listFiles()) {
    const button = document.createElement('button');
    button.textContent = file;
    button.className = file === active ? 'selected' : '';
    button.onclick = () => open(file);
    files.append(button);
  }
}
function syncModels(previous: Record<string, string>, current: Record<string, string>) {
  updatingModels = true;
  try {
    for (const [file, model] of models) {
      if (pendingModelWrites.has(file)) continue;
      if (previous[file] === current[file] || model.getValue() === current[file]) continue;
      if (model.getValue() !== previous[file]) {
        conflicts.add(file);
        status.textContent = 'Disk conflict: ' + file + '. Resolve before saving.';
        continue;
      }
      if (!(file in current)) {
        model.dispose();
        models.delete(file);
        if (active === file) active = undefined;
      } else model.setValue(current[file]);
    }
    for (const file of Object.keys(current)) modelFor(file);
    if (!active && Object.keys(current).length) open(Object.keys(current)[0]);
    else renderFiles();
  } finally { updatingModels = false; }
}

function modelFor(file: string) {
  let model = models.get(file);
  if (!model) {
    model = monaco.editor.createModel(workspace.readFile(file), language(file), monaco.Uri.parse('file:///' + file));
    models.set(file, model);
    model.onDidChangeContent(() => {
      if (updatingModels || conflicts.has(file)) return;
      pendingModelWrites.set(file, (pendingModelWrites.get(file) ?? 0) + 1);
      void editorAPI.writeFile(file, model!.getValue()).then(unwrap).catch(error => {
        status.textContent = String(error);
        conflicts.add(file);
      }).finally(() => {
        const remaining = (pendingModelWrites.get(file) ?? 1) - 1;
        if (remaining) pendingModelWrites.set(file, remaining);
        else pendingModelWrites.delete(file);
      });
    });
  }
  return model;
}
function open(file: string) {
  active = file;
  editor.setModel(modelFor(file));
  document.getElementById('filename')!.textContent = file;
  renderFiles();
}
function forget(file: string) {
  models.get(file)?.dispose();
  models.delete(file);
  active = undefined;
  editor.setModel(null);
  const next = workspace.listFiles()[0];
  if (next) open(next);
  else { document.getElementById('filename')!.textContent = 'Select a file'; renderFiles(); }
}
document.getElementById('resolve')!.onclick = async () => {
  if (!active || !conflicts.has(active)) return;
  const file = active;
  const model = models.get(file)!;
  if (confirm('Keep your local edit and replace the current disk file? Cancel to keep the disk version.')) {
    try { if (workspace instanceof FilesystemWorkspace) await workspace.resolveConflict(file, model.getValue()); else unwrap(await editorAPI.writeFile(file, model.getValue())); conflicts.delete(file); }
    catch (error) { status.textContent = String(error); }
  } else {
    conflicts.delete(file);
    if (workspace instanceof FilesystemWorkspace) await workspace.resolveConflict(file);
    if (workspace.listFiles().includes(file)) {
      updatingModels = true;
      try { model.setValue(workspace.readFile(file)); } finally { updatingModels = false; }
    } else forget(file);
  }
};
document.getElementById('create')!.onclick = async () => {
  const file = prompt('Workspace-relative file path', 'home/NewComponent.tsx');
  if (!file) return;
  try {
    if (workspace.listFiles().includes(file)) throw new Error('File already exists');
    unwrap(await editorAPI.createFile(file, ''));
    open(file);
  } catch (error) { status.textContent = String(error); }
};
document.getElementById('rename')!.onclick = async () => {
  if (!active || active === HOME_ENTRY) return;
  const old = active;
  const next = prompt('New file path', old);
  if (!next || next === old) return;
  try { unwrap(await editorAPI.renameFile(old, next)); forget(old); open(next); }
  catch (error) { status.textContent = String(error); }
};
document.getElementById('delete')!.onclick = async () => {
  if (!active || active === HOME_ENTRY || !confirm('Delete ' + active + '?')) return;
  const file = active;
  try { unwrap(await editorAPI.deleteFile(file)); forget(file); }
  catch (error) { status.textContent = String(error); }
};
function addResetHome(browser: BrowserWorkspace) {
  const button = document.createElement('button');
  button.textContent = 'Reset Home';
  document.querySelector('.file-actions')!.append(button);
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'reset-title');
  dialog.innerHTML = `<form method="dialog">
    <strong id="reset-title">Reset Home?</strong>
    <p>This will replace your Home files in this browser with the published version.
    Local edits and files you added to Home will be lost.</p>
    <button value="cancel" autofocus>Cancel</button>
    <button value="reset">Reset Home</button>
  </form>`;
  root.append(dialog);
  button.onclick = () => {
    dialog.returnValue = 'cancel';
    dialog.showModal();
  };
  dialog.onclose = async () => {
    if (dialog.returnValue !== 'reset') return;
    const panel = document.querySelector<HTMLElement>('.workspace')!;
    panel.inert = true;
    editor.updateOptions({ readOnly: true });
    status.textContent = 'Restoring Home…';
    try {
      await browser.resetHome();
      editor.setModel(null);
      for (const model of models.values()) model.dispose();
      models.clear();
      conflicts.clear();
      for (const file of browser.listFiles()) modelFor(file);
      open(HOME_ENTRY);
      document.querySelector('iframe')!.src = '/workspace-preview/';
    } catch (error) {
      status.textContent = 'Reset failed: ' + String(error);
    } finally {
      editor.updateOptions({ readOnly: false });
      panel.inert = false;
    }
  };
}

const workspaceReady = workspace.initialize();
bindEditorWorkspace(workspace, filesystem ? 'filesystem' : 'indexeddb', workspaceReady);
void registerWebMCP().catch(console.error);
workspaceReady.then(() => {
  if (workspace instanceof BrowserWorkspace) addResetHome(workspace);
  document.querySelector('iframe')!.src = '/workspace-preview/';
  for (const file of workspace.listFiles()) modelFor(file);
  (document.getElementById('create') as HTMLButtonElement).disabled = false;
  const first = workspace.listFiles().includes(HOME_ENTRY) ? HOME_ENTRY : workspace.listFiles()[0];
  if (first) open(first);
  else renderFiles();
}).catch(error => { status.textContent = String(error); });
