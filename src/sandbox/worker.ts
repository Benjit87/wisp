import { agentResponse, isAgentRoute } from '../backend/api/agent';
import { handleApi, isApiRoute } from '../backend/api/routes';

type Assets = { fetch(input: Request | URL): Promise<Response> };

export default {
  async fetch(request: Request, env: { ASSETS: Assets; WISP_AGENT_SECRET?: string }) {
    const url = new URL(request.url);
    if (isAgentRoute(url.pathname)) return agentResponse(request, fetch, env.WISP_AGENT_SECRET);
    if (!isApiRoute(url.pathname)) return env.ASSETS.fetch(request);
    const asset = await env.ASSETS.fetch(new URL('/__source-mode', url));
    const config = await asset.json();
    if (config.mode !== 'indexeddb') {
      return Response.json({ error: 'Workers requires an IndexedDB build' }, { status: 503 });
    }
    return handleApi(url.pathname, request.method, () => request.json(), config);
  },
};
