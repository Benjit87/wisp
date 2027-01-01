import { readSources, sourcePages, subscribeLocal, pageSnapshot, revisionOf } from './local-storage';
import { ensureModuleWorker, loadLocalPage } from './local-compiler';

import { SandboxWorkspace } from './workspace';
import { sandboxRoutes } from './routes';
import type { IRuntimeServices } from '../frontend/service-types';
import { readCompilationStatus, readRevision } from './local-storage';

const SandboxServices: IRuntimeServices = {
  routes: sandboxRoutes,
  workspace: (status, change) => new SandboxWorkspace(status, undefined, change),
  editor(workspace, refresh) {
    if (workspace instanceof SandboxWorkspace) addResetHome(workspace, refresh);
  },
  prepare: ensureModuleWorker,
  load: loadLocalPage,
  async diagnostics(workspace) {
    const coreVersion = document.documentElement.dataset.coreVersion ?? '';
    const sourceRevision = await revisionOf(await workspace.snapshot());
    const status = await readCompilationStatus(coreVersion);
    if (status?.sourceRevision === sourceRevision) return status;
    const revision = await readRevision('home', coreVersion);
    return {
      status: revision?.sourceRevision === sourceRevision ? 'succeeded' : 'pending',
      sourceRevision,
      diagnostics: [],
    };
  },
  subscribe(applyUpdate, setPages, setError) {
    let disposed = false;
    let refresh = 0;
    const refreshPages = () => {
      const current = ++refresh;
      void readSources()
        .then((files) => {
          if (!disposed && current === refresh) setPages(sourcePages(files));
        })
        .catch((error) => {
          if (!disposed && current === refresh) setError(String(error));
        });
    };
    refreshPages();
    const disconnect = subscribeLocal((event) => {
      if (event.type === 'sources') refreshPages();
      else if (event.coreVersion === document.documentElement.dataset.coreVersion) {
        void readSources()
          .then(async (files) => {
            const current = pageSnapshot(files, event.page);
            if (
              Object.hasOwn(current, event.page + '/index.tsx') &&
              (await revisionOf(current)) === event.sourceRevision
            )
              await applyUpdate(event);
          })
          .catch(console.error);
      }
    });

    return () => {
      disposed = true;
      disconnect();
    };
  },
};

function addResetHome(browser: SandboxWorkspace, refresh: () => void) {
  const root = document.getElementById('editor-root')!;
  const status = document.getElementById('status')!;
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

    status.textContent = 'Restoring Home…';
    try {
      await browser.resetHome();
      refresh();
    } catch (error) {
      status.textContent = 'Reset failed: ' + String(error);
    } finally {
      panel.inert = false;
    }
  };
}

export { SandboxServices as services };
