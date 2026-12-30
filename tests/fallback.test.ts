import assert from 'node:assert/strict';
import test from 'node:test';
import { BackendUnavailable, requestCompilation } from '../src/sandbox/local-compiler';

const snapshot = { page: 'home', files: {'home/index.tsx': 'draft'}, sourceRevision: 'a', coreVersion: 'b' };

test('compilation makes one direct request and classifies unavailable services', async t => {
  const failures = [
    () => Promise.reject(new TypeError('Network failed')),
    () => Promise.reject(new DOMException('Timed out', 'TimeoutError')),
    ...[404, 405, 408, 503].map(status => async () => new Response(null, {status})),
    async () => new Response('<html>', {headers: {'Content-Type': 'text/html'}}),
  ];
  const fetch = t.mock.method(globalThis, 'fetch');
  for (const failure of failures) {
    fetch.mock.mockImplementation(failure);
    await assert.rejects(requestCompilation(snapshot), BackendUnavailable);
  }
  assert.equal(fetch.mock.callCount(), failures.length);
  for (const {arguments: [url, init]} of fetch.mock.calls) {
    assert.equal(url, '/__compile-page');
    assert(init && typeof init.body === 'string');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(init.body), snapshot);
  }
});

test('version conflicts and source errors stay distinct from offline fallback', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}, {status: 409}));
  await assert.rejects(requestCompilation(snapshot), /Reload the application/);
  fetch.mock.mockImplementation(async () => Response.json({error: 'Invalid JSX'}, {status: 422}));
  await assert.rejects(requestCompilation(snapshot), /Invalid JSX/);
  fetch.mock.mockImplementation(async () => Response.json({entry: 'home.js'}));
  assert.deepEqual(await requestCompilation(snapshot), {entry: 'home.js'});
});
