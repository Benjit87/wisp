import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentResponse } from '../src/backend/api/agent';
import { run, type Item } from '../src/frontend/agent/session';
import { editorAPI } from '../src/frontend/editor/editor-api';
import { endpoint } from '../src/backend/agent/network';

const settings = { url: 'https://example.com/v1', key: 'sample-key', model: 'test' };
function request(body: object, path = '/__agent') {
  return new Request('https://wisp.example' + path, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + settings.key,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ url: settings.url, model: 'test', ...body }),
  });
}
test('Discovery forwards credentials separately and rejects private endpoints', async () => {
  for (const host of ['localhost', '127.0.0.1', '10.1.1.1', '[::1]', '169.254.169.254', '[::ffff:127.0.0.1]'])
    assert.throws(() => endpoint('https://' + host));
  const response = await agentResponse(request({}, '/__agent/models'), async (url, init) => {
    assert.equal(url, 'https://example.com/v1/models');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer sample-key');
    assert.equal(init?.redirect, 'manual');
    return Response.json({
      data: [{ id: 'test', pricing: { prompt: '0.01', completion: '0.02' }, context_length: 5000 }],
    });
  });
  assert.deepEqual(await response.json(), [{ id: 'test', input: 0.01, output: 0.02, limit: 5000 }]);
});

test('Model discovery never follows a provider redirect', async () => {
  const destinations: string[] = [];
  const response = await agentResponse(request({}, '/__agent/models'), async (url) => {
    destinations.push(String(url));
    return Response.redirect('https://other.example/models', 307);
  });
  assert.deepEqual(destinations, ['https://example.com/v1/models']);
  assert.equal(response.status, 502);
  assert.doesNotMatch(await response.text(), /sample-key|other.example/);
});

function completion(message: object, reason = 'stop') {
  return Response.json({
    choices: [{ index: 0, message, finish_reason: reason }],
    usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
  });
}
const state = {
  mode: 'Ask',
  operation: 'step',
  steps: 0,
  repairs: 0,
  context: 'home/',
  run: 'r',
  messages: [{ role: 'user', text: 'Hello' }],
};
test('AI SDK returns a single JSON answer and usage without offering mutations to Ask', async () => {
  let sent = '';
  const response = await agentResponse(request(state), async (url, init) => {
    sent = String(init?.body);
    return completion({ role: 'assistant', content: 'Hello' });
  });
  assert.match(response.headers.get('content-type')!, /application\/json/);
  assert.deepEqual(await response.json(), { text: 'Hello', calls: [], usage: { input: 5, output: 2 } });
  assert.notEqual(JSON.parse(sent).stream, true);
  assert.equal(JSON.parse(sent).stream_options, undefined);
  assert.match(sent, /readFile/);
  assert.doesNotMatch(sent, /applyChanges|sample-key/);
  assert.equal((await agentResponse(request({ ...state, steps: 6 }))).status, 400);
  assert.equal((await agentResponse(request({ ...state, operation: 'repair' }))).status, 400);
});
test('Sixth step can trigger three separate repairs and stop with diagnostics', async (t) => {
  let calls = 0,
    writes = 0;
  const items: Item[] = [];
  t.mock.method(editorAPI, 'listDir', async () => ({ success: true, data: [] }));
  t.mock.method(editorAPI, 'applyChanges', async () => ({
    success: true,
    data: { sourceRevision: String(++writes), changedPaths: [] },
  }));
  t.mock.method(editorAPI, 'getDiagnostics', async () => ({
    success: true,
    data: {
      sourceRevision: String(writes),
      status: 'failed',
      diagnostics: [{ path: 'home/index.tsx', line: 4, message: 'Syntax error' }],
    },
  }));
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/llms.txt') return new Response('docs');
    const body = JSON.parse(String(init.body));
    calls++;
    assert.equal(body.operation, calls > 6 ? 'repair' : 'step');
    const write = calls >= 6;
    const name = write ? 'applyChanges' : 'listDir';
    const args = write ? { changes: [{ type: 'writeFile', path: 'home/index.tsx', content: 'test' }] } : {};
    return agentResponse(request(body), async () =>
      completion(
        {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'call' + calls,
              type: 'function',
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        },
        'tool_calls',
      ),
    );
  });
  await run([], 'change', 'Build', settings, undefined, new AbortController().signal, {
    add: (item) => items.push(item),
    status() {},
    usage() {},
  });
  assert.equal(calls, 9);
  assert.equal(writes, 4);
  assert.match(items.at(-1)!.text, /home\/index.tsx:4/);
});

const writeCall = {
  id: 'id',
  name: 'applyChanges',
  input: { changes: [{ type: 'writeFile', path: 'home/index.tsx', content: 'edit' }] },
};

test('Cancellation after receiving a tool call never executes it', async (t) => {
  const cancel = new AbortController();
  t.mock.method(editorAPI, 'listDir', async () => ({ success: true, data: [] }));
  const spy = t.mock.method(editorAPI, 'applyChanges', async () => {
    throw new Error('unexpected write');
  });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === '/llms.txt') return new Response('docs');
    cancel.abort();
    return Response.json({ text: '', calls: [writeCall] });
  });
  await assert.rejects(
    run([], 'test', 'Build', settings, undefined, cancel.signal, {
      add() {},
      usage() {},
      status() {},
    }),
    { name: 'AbortError' },
  );
  assert.equal(spy.mock.callCount(), 0);
});

test('A duplicate call ID cannot apply a batch twice', async (t) => {
  t.mock.method(editorAPI, 'listDir', async () => ({ success: true, data: [] }));
  const writer = t.mock.method(editorAPI, 'applyChanges', async () => ({
    success: true,
    data: { sourceRevision: '1', changedPaths: [] },
  }));
  t.mock.method(editorAPI, 'getDiagnostics', async () => ({
    success: true,
    data: { status: 'succeeded', sourceRevision: '1', diagnostics: [] },
  }));
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    url === '/llms.txt' ? new Response('docs') : Response.json({ text: '', calls: [writeCall] }),
  );
  await assert.rejects(
    run([], 'test', 'Build', settings, undefined, new AbortController().signal, {
      add() {},
      usage() {},
      status() {},
    }),
    /Duplicate/,
  );
  assert.equal(writer.mock.callCount(), 1);
});

test('A bad later call blocks the entire response before any edit', async (t) => {
  t.mock.method(editorAPI, 'listDir', async () => ({ success: true, data: [] }));
  const writer = t.mock.method(editorAPI, 'applyChanges', async () => {
    throw new Error('unexpected write');
  });
  let calls: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    url === '/llms.txt' ? new Response('docs') : Response.json({ text: '', calls }),
  );
  for (const invalid of [
    writeCall,
    { id: '2', name: 'readFile', input: { path: '../outside' } },
    { id: '2', name: 'readFile', input: {} },
    { id: '2', name: 'deleteFile', input: { path: 'home/item' } },
  ]) {
    calls = [writeCall, invalid];
    await assert.rejects(
      run([], 'test', 'Build', settings, undefined, new AbortController().signal, {
        add() {},
        usage() {},
        status() {},
      }),
    );
  }
  assert.equal(writer.mock.callCount(), 0);
});

test('Summary and final answer each use one complete response without requiring usage', async (t) => {
  const items: Item[] = [];
  const operations: string[] = [];
  t.mock.method(editorAPI, 'listDir', async () => ({ success: true, data: [] }));
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/llms.txt') return new Response('docs');
    const body = JSON.parse(String(init.body));
    operations.push(body.operation);
    return agentResponse(request(body), async () =>
      Response.json({
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: body.operation === 'summary' ? 'brief' : 'answer' },
            finish_reason: 'stop',
          },
        ],
      }),
    );
  });
  await run(
    [
      { role: 'user', text: 'previous' },
      { role: 'assistant', text: 'reply' },
    ],
    'test',
    'Ask',
    settings,
    1,
    new AbortController().signal,
    {
      add: (item) => items.push(item),
      usage() {},
      status() {},
    },
  );
  assert.deepEqual(operations, ['summary', 'step']);
  assert.deepEqual(items, [{ kind: 'assistant', text: 'answer' }]);
});

test('Empty or truncated answers return a structured error', async () => {
  for (const [content, reason] of [
    ['', 'stop'],
    ['partial', 'length'],
  ]) {
    const result = await agentResponse(request(state), async () =>
      completion({ role: 'assistant', content }, reason),
    );
    assert.equal(result.status, 502);
    assert.equal(typeof (await result.json()).error, 'string');
  }
});
