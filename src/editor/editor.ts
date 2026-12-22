import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import 'monaco-editor/esm/vs/language/typescript/monaco.contribution';
import 'monaco-editor/esm/vs/language/css/monaco.contribution';
import './editor.css';
import { isPageName, type PageRoute } from '../core/routes';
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
defaults.addExtraLib('declare module "@core" { export const Button: import("react").ComponentType<import("react").ComponentProps<"button">>; }', 'file:///core.d.ts');
for (const [asset, target] of [
  ['react.d.ts', 'file:///node_modules/@types/react/index.d.ts'],
  ['global.d.ts', 'file:///node_modules/@types/react/global.d.ts'],
  ['jsx-runtime.d.ts', 'file:///node_modules/@types/react/jsx-runtime.d.ts'],
  ['csstype.d.ts', 'file:///node_modules/csstype/index.d.ts'],
]) {
  void fetch('/editor-assets/types/' + asset).then(response => response.text()).then(source => defaults.addExtraLib(source, target));
}

void fetch('/editor-assets/library-types.json')
  .then(response => response.json() as Promise<Record<string, string>>)
  .then(declarations => {
    for (const [file, source] of Object.entries(declarations)) defaults.addExtraLib(source, file);
  })
  .catch(error => console.error('Could not load shared library types', error));

const root = document.getElementById('editor-root')!;
root.innerHTML = `<header><strong>Wisp Editor</strong><span id="status" role="status">Opening workspace…</span><a href="/">Open preview</a></header>
<div class="workspace"><aside><div class="files-heading"><strong>Files</strong></div><div class="file-actions"><button id="create-page" disabled>New Page</button><button id="create" disabled>New File</button></div><div id="files"></div></aside>
<section class="source"><div class="toolbar"><span id="filename">Select a file</span><button id="resolve">Resolve conflict</button><button id="rename">Rename</button><button id="delete">Delete</button></div><div id="code"></div></section>
<section class="preview"><div class="toolbar">Live preview <select id="route"><option value="/">Home (core)</option></select></div><iframe title="Live page preview" src="about:blank"></iframe></section></div>`;
const status = document.getElementById('status')!;
const files = document.getElementById('files')!;
const configuration = await fetch('/__source-mode').then(response => response.json());
const filesystem = configuration.mode === 'filesystem';
const onStatus = (message: string) => { status.textContent = message; };
const workspace: EditorWorkspace = filesystem ? new FilesystemWorkspace(onStatus, syncModels, updateRoutes) : new BrowserWorkspace(onStatus, updateRoutes, syncModels);
let updatingModels = false;
const conflicts = new Set<string>();
const editor = monaco.editor.create(document.getElementById('code')!, { theme: 'vs-dark', automaticLayout: true, minimap: { enabled: false }, fontSize: 14 });
let active: string | undefined;
const models = new Map<string, monaco.editor.ITextModel>();
const language = (file: string) => file.endsWith('.css') ? 'css' : /\.jsx?$/.test(file) ? 'javascript' : 'typescript';

function renderFiles() {
  files.replaceChildren();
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
      void workspace.writeFile(file, model!.getValue()).catch(error => { status.textContent = String(error); });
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
    try { if (workspace instanceof FilesystemWorkspace) await workspace.resolveConflict(file, model.getValue()); else await workspace.writeFile(file, model.getValue()); conflicts.delete(file); }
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
document.getElementById('create-page')!.onclick = async () => {
  const name = prompt('Page name');
  if (name === null) return;
  try {
    if (!isPageName(name)) throw new Error('Use a valid, non-reserved page name with letters, digits, underscores or hyphens');
    const file = name + '/index.tsx';
    if (workspace.listFiles().includes(file)) throw new Error('Page already exists: ' + name);
    const source = `export default function Page() {
  return <h1>{${JSON.stringify(name)}}</h1>;
}
`;
    await workspace.createFile(file, source);
    open(file);
  } catch (error) { status.textContent = String(error); }
};
document.getElementById('create')!.onclick = async () => {
  const file = prompt('Workspace-relative file path', 'page/index.tsx');
  if (!file) return;
  try {
    if (workspace.listFiles().includes(file)) throw new Error('File already exists');
    await workspace.createFile(file, '');
    open(file);
  } catch (error) { status.textContent = String(error); }
};
document.getElementById('rename')!.onclick = async () => {
  if (!active) return;
  const old = active;
  const next = prompt('New file path', old);
  if (!next || next === old) return;
  try { await workspace.renameFile(old, next); forget(old); open(next); }
  catch (error) { status.textContent = String(error); }
};
document.getElementById('delete')!.onclick = async () => {
  if (!active || !confirm('Delete ' + active + '?')) return;
  const file = active;
  try { await workspace.removeFile(file); forget(file); }
  catch (error) { status.textContent = String(error); }
};
const routeSelect = document.getElementById('route') as HTMLSelectElement;
function updateRoutes(pages: PageRoute[]) {
  const selected = routeSelect.value;
  routeSelect.replaceChildren(new Option('Home (core)', '/'));
  for (const page of pages) routeSelect.add(new Option(page.name, page.route));
  routeSelect.value = pages.some(page => page.route === selected) ? selected : '/';
  if (selected !== routeSelect.value) document.querySelector('iframe')!.src = '/workspace-preview' + routeSelect.value;
}
routeSelect.onchange = event => {
  document.querySelector('iframe')!.src = '/workspace-preview' + (event.target as HTMLSelectElement).value;
};
workspace.initialize().then(() => {
  routeSelect.value = '/';
  document.querySelector('iframe')!.src = '/workspace-preview' + routeSelect.value;
  for (const file of workspace.listFiles()) modelFor(file);
  (document.getElementById('create-page') as HTMLButtonElement).disabled = false;
  (document.getElementById('create') as HTMLButtonElement).disabled = false;
  const first = workspace.listFiles()[0];
  if (first) open(first);
  else renderFiles();
}).catch(error => { status.textContent = String(error); });
