import libraries from '../dist/libraries.json';
import { configureLibraries } from '../src/hmr/shared';
import { compileBrowserPage } from '../src/hmr/workspaces';
import { transformSource } from './transform';

configureLibraries(libraries);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const health = url.pathname === '/__health';
    if (!health && url.pathname !== '/__compile-page') return env.ASSETS.fetch(request);
    const method = health ? 'GET' : 'POST';
    if (request.method !== method) return new Response(null, { status: 405, headers: { Allow: method } });

    const asset = await env.ASSETS.fetch(new URL('/__source-mode', url));
    const config = await asset.json();
    if (config.mode !== 'indexeddb') {
      return Response.json({ error: 'Workers requires an IndexedDB build' }, { status: 503 });
    }
    if (health) return Response.json(config, { headers: { 'Cache-Control': 'no-store' } });

    try {
      const { page, files, coreVersion, sourceRevision } = await request.json();
      if (coreVersion !== config.coreVersion) {
        return Response.json({ error: 'Core build changed; reload the application' }, { status: 409 });
      }
      const result = await compileBrowserPage(page, files, coreVersion, transformSource);
      return Response.json({ ...result, sourceRevision, coreVersion });
    } catch (error) {
      return Response.json({ error: String(error) }, { status: 422 });
    }
  },
};
