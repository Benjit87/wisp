import { endpoint } from '../agent/network';
import { connection, respond, failure } from '../agent/service';

export const isAgentRoute = (path: string) => path === '/__agent' || path === '/__agent/models';
export async function agentResponse(request: Request, send: typeof fetch = fetch) {
  if (request.method !== 'POST') return failure('POST required', 405);
  const key = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (
    !key ||
    !request.headers.get('content-type')?.startsWith('application/json') ||
    (request.headers.get('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin')
  )
    return failure('Use a same-origin JSON request with a provider key.');
  let body, baseURL;
  try {
    body = await request.json();
    baseURL = endpoint(connection.parse(body).url);
  } catch {
    return failure('Enter a public HTTPS provider base URL.');
  }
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
  return respond(body, baseURL, key, signal, safeFetch, new URL(request.url).pathname === '/__agent/models');
}
