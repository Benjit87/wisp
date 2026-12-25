import './libraries';
import { agentResponse, isAgentRoute } from '../agent/backend';
import { compileBrowserPage } from './workspaces';

type Config = { mode: string; coreVersion: string };
type CompileInput = { page: string; files: Record<string, string>; coreVersion: string; sourceRevision: string };
type Assets = { fetch(input: Request | URL): Promise<Response> };

export function isApiRoute(path: string) {
  return path === '/__health' || path === '/__compile-page';
}

export async function handleApi(
  path: string, method: string | undefined, readJson: () => Promise<CompileInput>, config: Config,
) {
  const health = path === '/__health';
  const allowed = health ? 'GET' : 'POST';
  if (method !== allowed) return new Response(null, { status: 405, headers: { Allow: allowed } });
  if (health) return Response.json(config, { headers: { 'Cache-Control': 'no-store' } });
  if (config.mode !== 'indexeddb') return new Response('Source mode unavailable', { status: 404 });

  try {
    const { page, files, coreVersion, sourceRevision } = await readJson();
    if (coreVersion !== config.coreVersion) {
      return Response.json({ error: 'Core build changed; reload the application' }, { status: 409 });
    }
    const result = await compileBrowserPage(page, files, coreVersion);
    return Response.json({ ...result, sourceRevision, coreVersion });
  } catch (error) {
    return Response.json({ error: String(error) }, { status: 422 });
  }
}

export default {
  async fetch(request: Request, env: { ASSETS: Assets }) {
    const url = new URL(request.url);
    if (isAgentRoute(url.pathname)) return agentResponse(request);
    if (!isApiRoute(url.pathname)) return env.ASSETS.fetch(request);
    const asset = await env.ASSETS.fetch(new URL('/__source-mode', url));
    const config = await asset.json();
    if (config.mode !== 'indexeddb') {
      return Response.json({ error: 'Workers requires an IndexedDB build' }, { status: 503 });
    }
    return handleApi(url.pathname, request.method, () => request.json(), config);
  },
};
