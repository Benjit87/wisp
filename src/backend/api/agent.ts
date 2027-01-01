import { endpoint } from '../agent/network';
import { connection, respond, failure } from '../agent/service';

import { credentialRequest, connectionStatus, sealCredential, readCredential } from '../agent/credentials';
const credentials = '/__agent/credentials';
export const isAgentRoute = (path: string) =>
  path === '/__agent' || path === '/__agent/models' || path === credentials;

export async function agentResponse(request: Request, send: typeof fetch = fetch, secret?: string, stateSecret?:string) {
  const url = new URL(request.url);
  const secure = url.protocol === 'https:';
  if (request.method !== 'POST') return failure('POST required', 405);
  if (!secure && (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    return failure('HTTPS required.', 403);
  const headers = request.headers;
  if (
    headers.get('origin') !== url.origin ||
    (headers.has('sec-fetch-site') && headers.get('sec-fetch-site') !== 'same-origin')
  )
    return failure('Same-origin requests only.', 403);
  if (
    headers.has('authorization') ||
    headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  )
    return failure('Use a JSON request with cookie authentication.');
  const body = await request.json().catch(() => null);
  const action = url.pathname === credentials ? credentialRequest.safeParse(body) : undefined;
  if (action && !action.success) return failure('Invalid credential request.');
  if (action?.data?.action === 'disconnect') return connectionStatus(false, secure, '');
  if (!secret) return failure('Configure WISP_AGENT_SECRET on the backend.', 503);
  if (!action && body && Object.hasOwn(body, 'key')) return failure('Connect before using the agent.');
  let baseURL;
  try {
    baseURL = endpoint(connection.parse(body).url);
  } catch {
    return failure('Enter a public HTTPS provider base URL.');
  }
  if (action?.data?.action === 'connect') {
    const cookie = await sealCredential(secret, baseURL, action.data.key);
    if (cookie.length > 4000) return failure('Credential is too long.');
    return connectionStatus(true, secure, cookie);
  }
  const key = await readCredential(request, secret, baseURL);
  if (action) return connectionStatus(!!key, secure);
  if (!key) return failure('Reconnect your provider to continue.', 401);
  const signal = request.signal;
  // Workers use the public fetch binding. Node injects its address-checking dispatcher.
  const safeFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin !== new URL(baseURL).origin) throw new Error('Provider origin changed');
    // Workers only supports manual or follow. Never follow a provider redirect with the key.
    const response = await send(url.href, { ...init, redirect: 'manual', signal });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new Error('Provider redirect blocked');
    }
    return response;
  };
  return respond(body, baseURL, key, signal, safeFetch, url.pathname === '/__agent/models', stateSecret ?? secret, !!stateSecret);
}
