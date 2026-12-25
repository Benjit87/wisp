import { Agent, fetch as send } from 'undici';
import { lookup } from 'node:dns';
import { publicAddress } from './network';

// Check the actual addresses used by the socket, including on reconnect.
const dispatcher = new Agent({
  connect: {
    lookup(host, options, callback) {
      lookup(host, { ...options, all: true }, (error, addresses) => {
        if (error || !addresses.length || addresses.some((row) => !publicAddress(row.address))) {
          callback(error || new Error('Private provider address'), '', 0);
        } else if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      });
    },
  },
});
export const providerFetch: typeof fetch = async (url, options) => {
  const result = await send(String(url), {
    ...(options as Parameters<typeof send>[1]),
    dispatcher,
    redirect: 'error',
  });
  return new Response(result.body as ReadableStream, {
    status: result.status,
    headers: Object.fromEntries(result.headers),
  });
};
