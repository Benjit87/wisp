import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentResponse } from './backend';
import { run, type Item } from './session';
import { editorAPI } from '../editor/editor-api';
import { endpoint } from './network';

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

function sse(delta: object, reason = 'stop') {
  const chunks = [
    { choices: [{ index: 0, delta, finish_reason: null }] },
    {
      choices: [{ index: 0, delta: {}, finish_reason: reason }],
      usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
    },
  ];
  return new Response(chunks.map((c) => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n', {
    headers: { 'content-type': 'text/event-stream' },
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
test('AI SDK streams text and usage without offering mutations to Ask', async () => {
  let sent = '';
  const response = await agentResponse(request(state), async (url, init) => {
    sent = String(init?.body);
    return sse({ role: 'assistant', content: 'Hello' });
  });
  const output = await response.text();
  assert.match(sent, /readFile/);
  assert.doesNotMatch(sent, /applyChanges|sample-key/);
  assert.match(output, /Hello/);
  assert.match(output, /"input":5,"output":2/);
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
      sse(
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
    update() {},
    status() {},
    usage() {},
  });
  assert.equal(calls, 9);
  assert.equal(writes, 4);
  assert.match(items.at(-1)!.text, /home\/index.tsx:4/);
});

test('Cancellation after receiving a tool call never executes it', async (t) => {
  const cancel = new AbortController();
  t.mock.method(editorAPI, 'listDir', async () => ({ success: true, data: [] }));
  const spy = t.mock.method(editorAPI, 'applyChanges', async () => {
    throw new Error('unexpected write');
  });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === '/llms.txt') return new Response('docs');
    cancel.abort();
    return new Response(
      JSON.stringify({ type: 'call', call: { id: 'id', name: 'applyChanges', input: { changes: [] } } }) +
        '\n{"type":"done","usage":{}}\n',
    );
  });
  await assert.rejects(
    run([], 'test', 'Build', settings, undefined, cancel.signal, {
      add() {},
      update() {},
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
    url === '/llms.txt'
      ? new Response('docs')
      : new Response(
          JSON.stringify({ type: 'call', call: { id: 'id', name: 'applyChanges', input: { changes: [] } } }) +
            '\n{"type":"done","usage":{}}\n',
        ),
  );
  await assert.rejects(
    run([], 'test', 'Build', settings, undefined, new AbortController().signal, {
      add() {},
      update() {},
      usage() {},
      status() {},
    }),
    /Duplicate/,
  );
  assert.equal(writer.mock.callCount(), 1);
});
