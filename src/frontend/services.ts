import { contextHeaders, eventsForWorkspace } from './context';
import { FilesystemWorkspace, RemoteWorkspace } from './editor/workspace';
import { selfHostedRoutes } from './router/routes';
import { connectHMR } from './runtime/hmr-client';
import type { IRuntimeServices } from './service-types';

const disk = () => document.documentElement.dataset.sourceMode === 'filesystem';
const SelfHostedServices: IRuntimeServices = {
  routes: selfHostedRoutes,
  workspace: (status, change) =>
    disk() ? new FilesystemWorkspace(status, change) : new RemoteWorkspace(status, change),
  async diagnostics() {
    const response = await fetch(disk() ? '/__filesystem-diagnostics' : '/__remote-diagnostics', {
      headers: contextHeaders,
    });
    if (!response.ok) throw new Error('Could not retrieve diagnostics');
    return response.json();
  },
  async load(page) {
    const response = await fetch('/__page/' + page, { headers: contextHeaders });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  },
  subscribe(update, registry, error) {
    if (disk()) return connectHMR(update, '/__hmr', registry);
    const events = eventsForWorkspace();
    events.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === 'page-registry') registry(message.pages);
      else if (message.page) void update(message).catch((reason) => error(String(reason)));
    };
    return () => events.close();
  },
};

export { SelfHostedServices as services };
