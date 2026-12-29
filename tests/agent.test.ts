import { loadConnection } from '../src/frontend/agent/settings';
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { agentResponse as handle } from '../src/backend/api/agent';
import { credential, post, run, type Item } from '../src/frontend/agent/session';
import { editorAPI } from '../src/frontend/editor/editor-api';
import { endpoint } from '../src/backend/agent/network';

const agentResponse = (req: Request, send: typeof fetch = fetch) => handle(req, send, 'test-only-secret');
const envelope = { state: 'opaque', usage: { input: 0, output: 0, cost: null } };
const settings = { url: 'https://example.com/v1', model: 'test' };
let cookie = '';
const route = '/__agent/credentials';
const connect = { action: 'connect', url: settings.url, key: 'sample-key' };
before(async () => {
  const response = await agentResponse(request(connect, route));
  cookie = response.headers.get('set-cookie')!.split(';')[0];
});
function request(body: object, path = '/__agent', value = cookie) {
  return new Request('https://wisp.example' + path, {
    method: 'POST',
    headers: {
      origin: 'https://wisp.example',
      cookie: value,
      'content-type': 'application/json',
    },
    body: JSON.stringify(path === route ? body : { url: settings.url, model: 'test', ...body }),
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
const state = { mode: 'Ask', prompt: 'Hello', workspace: { docs: '', tree: [], documentation: {} } };
test('AI SDK returns a single JSON answer and usage without offering mutations to Ask', async () => {
  let sent = '';
  const response = await agentResponse(request(state), async (url, init) => {
    sent = String(init?.body);
    return completion({ role: 'assistant', content: 'Hello' });
  });
  assert.match(response.headers.get('content-type')!, /application\/json/);
  const answer = await response.json();
  assert.ok(answer.state);
  assert.doesNotMatch(answer.state, /sample-key/);
  assert.deepEqual(answer, {
    state: answer.state,
    text: 'Hello',
    calls: [],
    usage: { input: 5, output: 2, cost: null },
  });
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
    assert.equal(body.operation, undefined);
    return agentResponse(request(body), async (_, init) => {
      calls++;
      if (calls > 6) assert.match(String(init?.body), /Fix the latest compilation errors/);
      const write = calls >= 6;
      const name = write ? 'applyChanges' : 'listDir';
      const args = write ? { changes: [{ type: 'writeFile', path: 'home/index.tsx', content: 'test' }] } : {};
      return completion(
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
      );
    });
  });
  await run({}, 'change', 'Build', settings, undefined, new AbortController().signal, {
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
    return Response.json({ ...envelope, text: '', calls: [writeCall] });
  });
  await assert.rejects(
    run({}, 'test', 'Build', settings, undefined, cancel.signal, {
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
    url === '/llms.txt' ? new Response('docs') : Response.json({ ...envelope, text: '', calls: [writeCall] }),
  );
  await assert.rejects(
    run({}, 'test', 'Build', settings, undefined, new AbortController().signal, {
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
    url === '/llms.txt' ? new Response('docs') : Response.json({ ...envelope, text: '', calls }),
  );
  for (const invalid of [
    writeCall,
    { id: '2', name: 'readFile', input: { path: '../outside' } },
    { id: '2', name: 'readFile', input: {} },
    { id: '2', name: 'deleteFile', input: { path: 'home/item' } },
  ]) {
    calls = [writeCall, invalid];
    await assert.rejects(
      run({}, 'test', 'Build', settings, undefined, new AbortController().signal, {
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
    return agentResponse(request(body), async (_, init) => {
      const summary = String(init?.body).includes('Summarize the conversation');
      operations.push(summary ? 'summary' : 'step');
      return Response.json({
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: summary ? 'brief' : 'answer' },
            finish_reason: 'stop',
          },
        ],
      });
    });
  });
  const conversation = {};
  const view = { add: (item: Item) => items.push(item), usage() {}, status() {} };
  await run(conversation, 'previous', 'Plan', settings, undefined, new AbortController().signal, view);
  items.length = operations.length = 0;
  await run(
    conversation,
    'test',
    'Ask',
    settings,
    { id: 'test', limit: 1 },
    new AbortController().signal,
    view,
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

function toolReply(name: string, args: object, id = 'action') {
  return completion(
    {
      role: 'assistant',
      tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
    },
    'tool_calls',
  );
}

test('Signed state rejects tampering, unexpected results and changed providers before inference', async () => {
  const first = await agentResponse(
    request({ ...state, info: { id: 'test', input: 0.01, output: 0.02 } }),
    async () => toolReply('listDir', {}),
  );
  const pending = await first.json();
  assert.equal(first.headers.get('cache-control'), 'no-store');
  const result = { id: 'action', result: { success: true, data: [] } };
  const next = { state: pending.state, results: [result] };
  let invoked = 0;
  const send = async () => {
    invoked++;
    return completion({ role: 'assistant', content: 'Done' });
  };
  for (const invalid of [
    { ...next, state: pending.state.replace('Hello', 'Edited') },
    { ...next, state: 'invalid' },

    { ...next, results: [result, result] },
    { ...next, results: [] },
    { ...next, results: [{ ...result, id: 'wrong' }] },
    { ...next, results: [{ ...result, result: { success: true, data: 'wrong type' } }] },
    { ...next, mode: 'Build' },
    { ...state, state: pending.state },
  ])
    assert.equal((await agentResponse(request(invalid), send)).status, 400);
  assert.equal((await handle(request(next), send, 'different-key')).status, 401);
  assert.equal((await agentResponse(request({ ...next, url: 'https://example.org/v1' }), send)).status, 401);
  assert.equal(invoked, 0);
  const done = await (await agentResponse(request(next), send)).json();
  assert.equal(done.text, 'Done');
  assert.equal(done.usage.input, 10);
  assert.equal(done.usage.output, 4);
  assert.ok(Math.abs(done.usage.cost - 0.18) < 1e-10);
  assert.equal((await agentResponse(request({ ...next, state: done.state }), send)).status, 400);
  assert.equal(invoked, 1);
});

test('Mismatched diagnostics stop the run without a repair', async () => {
  const pending = await (
    await agentResponse(request({ ...state, mode: 'Build' }), async () =>
      toolReply('applyChanges', writeCall.input),
    )
  ).json();
  const after = await (
    await agentResponse(
      request({
        state: pending.state,
        results: [
          {
            id: 'action',
            result: { success: true, data: { sourceRevision: 'a', changedPaths: ['home/index.tsx'] } },
          },
        ],
      }),
    )
  ).json();
  assert.equal(after.check.revision, 'a');
  const check = { id: after.check.id, sourceRevision: 'b', status: 'failed', diagnostics: [], sources: {} };
  const result = await agentResponse(request({ state: after.state, check }), async () => {
    throw Error('unexpected repair');
  });
  assert.match((await result.json()).text, /could not be verified/);
});

test('Missing secret fails closed for chat', async () => {
  const response = await handle(request(state), async () => {
    throw Error('unexpected inference');
  });
  assert.equal(response.status, 503);
});

test('Cookie is encrypted, randomized, host-only, scoped, session-only and endpoint bound', async () => {
  const issue = await agentResponse(request(connect, route));
  const header = issue.headers.get('set-cookie')!;
  assert.equal(issue.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await issue.json(), { connected: true });
  assert.doesNotMatch(header, /sample-key|Domain=|Max-Age|Expires/i);
  for (const flag of ['Path=/__agent', 'HttpOnly', 'Secure', 'SameSite=Strict'])
    assert.ok(header.includes(flag));
  assert.notEqual(header.split(';')[0], cookie);
  const status = async (url: string, value: string) =>
    (await (await agentResponse(request({ action: 'status', url }, route, value))).json()).connected;
  assert.equal(await status('https://EXAMPLE.com/v1/', cookie), true);
  assert.equal(await status('https://example.com/other', cookie), false);
  let calls = 0;
  for (const invalid of [
    '',
    cookie + '; ' + cookie,
    cookie.slice(0, -6) + 'ABCDEF',
    'wisp_agent=v1.broken',
  ]) {
    const response = await agentResponse(request({}, '/__agent/models', invalid), async () => {
      calls++;
      return Response.json({});
    });
    assert.equal(response.status, 401);
    const cleared = await agentResponse(request({ action: 'disconnect' }, route, invalid));
    assert.match(cleared.headers.get('set-cookie')!, /Path=\/__agent;.*Max-Age=0/);
    assert.deepEqual(await cleared.json(), { connected: false });
  }
  assert.equal(calls, 0);
});

test('Credential expiry is checked on the server', async (t) => {
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 86400000);
  assert.equal((await agentResponse(request(state))).status, 401);
});

test('All agent routes reject foreign origins and browser bearer credentials', async () => {
  for (const path of [route, '/__agent', '/__agent/models']) {
    for (const [header, value] of [
      ['origin', 'https://other.example'],
      ['origin', ''],
      ['authorization', 'Bearer old'],
      ['sec-fetch-site', 'same-site'],
      ['content-type', 'text/plain'],
    ]) {
      const req = request(connect, path);
      req.headers.set(header, value);
      const response = await agentResponse(req);
      assert.ok([400, 403].includes(response.status));
      assert.equal(response.headers.get('set-cookie'), null);
    }
  }
  const local = async (host: string) => {
    const req = request(connect, route);
    req.headers.set('origin', 'http://' + host);
    return agentResponse(new Request('http://' + host + route, req));
  };
  assert.equal((await local('wisp.example')).status, 403);
  const dev = await local('127.0.0.1:3000');
  assert.equal(dev.status, 200);
  assert.doesNotMatch(dev.headers.get('set-cookie')!, /Secure/);
});

test('Legacy keys are removed before chat or discovery and only connect sends a new key', async (t) => {
  let saved = JSON.stringify({ ...settings, key: 'sample-key' });
  const migrated = loadConnection({
    getItem: () => saved,
    setItem: (_, value) => {
      saved = value;
    },
    removeItem: () => {
      saved = '';
    },
  });
  assert.equal(migrated.legacy, true);
  assert.deepEqual(JSON.parse(saved), settings);
  const requests: RequestInit[] = [];
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    requests.push(init);
    return Response.json({ connected: true });
  });
  await credential({ action: 'connect', key: 'fresh', url: settings.url });
  await credential({ action: 'status', url: settings.url });
  for (const path of ['/__agent/models', '/__agent'])
    await post(migrated.settings, {}, new AbortController().signal, path);
  assert.match(String(requests[0].body), /fresh/);
  assert.doesNotMatch(JSON.stringify(requests.slice(1)), /fresh|sample-key|Bearer/);
  for (const req of requests) assert.equal(req.credentials, 'same-origin');
});

test('Worker serves BYOK independently of static assets and requires a signing secret', async () => {
  const worker = (await import('../src/sandbox/worker')).default;
  const ASSETS = {fetch: async () => { throw Error('Unexpected asset fetch'); }};
  const missing = await worker.fetch(request(connect, route), {ASSETS});
  assert.equal(missing.status, 503);
  const env = {ASSETS, WISP_AGENT_SECRET: 'worker-test'};
  const issue = await worker.fetch(request(connect, route), env);
  const value = issue.headers.get('set-cookie')!.split(';')[0];
  const status = await worker.fetch(request({ action: 'status', url: settings.url }, route, value), {
    ...env,
  });
  assert.deepEqual(await status.json(), { connected: true });
});

test('Provider authentication failures prompt reconnection without echoing the response', async () => {
  for (const path of ['/__agent', '/__agent/models']) {
    const response = await agentResponse(request(state, path), async () =>
      Response.json({ error: { message: 'sample-key' } }, { status: 401 }),
    );
    assert.equal(response.status, 401);
    assert.doesNotMatch(await response.text(), /sample-key/);
  }
});
