import { createPatch } from 'diff';
import { editorAPI, type EditorResult, type MutationResult } from '../editor/editor-api';
import { executeEditorTool } from '../editor/editor-tools';
import type { CompilationStatus } from '../editor/diagnostics';
import { allowed, type Call, type Event, type Message, type Mode, type Settings, type Usage } from './protocol';

export async function post(settings: Settings, body: object, signal: AbortSignal, path = '/__agent') {
  const response = await fetch(path, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + settings.key,
    },
    body: JSON.stringify({ url: settings.url, model: settings.model, ...body }),
  });
  if (!response.ok)
    throw new Error((await response.json().catch(() => null))?.error || 'Wisp backend unavailable.');
  return response;
}

async function files(signal: AbortSignal, path = 'home'): Promise<string[]> {
  signal.throwIfAborted();
  const result = await editorAPI.listDir(path);
  if (!result.success) throw new Error(result.error.message);
  const paths: string[] = [];
  for (const item of result.data) {
    if (item.type === 'file') paths.push(item.path);
    else paths.push(...(await files(signal, item.path)));
  }
  return paths;
}

async function snapshot(paths: string[]) {
  const sources: Record<string, string> = {};
  for (const path of paths) {
    const file = await editorAPI.readFile(path);
    if (file.success) sources[path] = file.data.content;
  }
  return sources;
}

async function diagnostics(revision: string, signal: AbortSignal) {
  for (let attempt = 0; attempt < 100; attempt++) {
    signal.throwIfAborted();
    const result = await editorAPI.getDiagnostics();
    if (!result.success) throw new Error(result.error.message);
    const status = result.data;
    if (status.sourceRevision === revision && ['failed', 'succeeded'].includes(status.status)) return status;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('Changes saved. Compilation for this revision could not be verified.');
}

export type Item = { kind: 'user' | 'assistant' | 'notice' | 'tool'; text: string; title?: string };
type View = {
  add: (item: Item) => void;
  update: (text: string) => void;
  usage: (usage: Usage) => void;
  status: (value: string) => void;
};
type Operation = 'step' | 'summary' | 'repair' | 'finish';
class ContextError extends Error {}

async function stream(response: Response, update: (text: string) => void) {
  const calls: Call[] = [];
  let text = '',
    buffer = '',
    usage: Usage | undefined;
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += chunk.value;
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) {
      const event: Event = JSON.parse(line);
      if (event.type === 'error') throw event.context ? new ContextError(event.message) : new Error(event.message);
      if (event.type === 'call') calls.push(event.call);
      if (event.type === 'text') {
        text += event.text;
        update(text);
      }
      if (event.type === 'done') usage = event.usage;
    }
  }
  if (!usage || buffer.trim() || (!text && !calls.length))
    throw new Error('Incomplete provider response. No pending tools were executed.');
  return { text, calls, usage };
}

export async function run(
  history: Message[],
  prompt: string,
  mode: Mode,
  settings: Settings,
  limit: number | undefined,
  signal: AbortSignal,
  view: View,
) {
  const run = crypto.randomUUID();
  const seen = new Set<string>();
  let steps = 0,
    repairs = 0,
    status: CompilationStatus | undefined;
  history.push({ role: 'user', text: prompt });
  const docs = await fetch('/llms.txt', { signal }).then((res) => (res.ok ? res.text() : ''));
  let tree = await files(signal);
  const documentation = await snapshot(tree.filter((path) => /\.mdx?$/i.test(path)));

  async function request(operation: Operation, messages = history) {
    signal.throwIfAborted();
    const summary = operation === 'summary';
    const context = summary
      ? ''
      : JSON.stringify({
          docs,
          documentation,
          tree,
          status,
          sources: operation === 'repair' ? await snapshot(tree) : undefined,
        });
    view.status(
      summary ? 'Summarizing' : operation === 'repair' ? 'Repair ' + (repairs + 1) + ' of 3' : 'Thinking',
    );
    const response = await post(settings, { run, mode, operation, steps, repairs, context, messages }, signal);
    let started = false;
    const result = await stream(response, (text) => {
      if (summary) return;
      if (!started) view.add({ kind: 'assistant', text });
      else view.update(text);
      started = true;
    });
    signal.throwIfAborted();
    view.usage(result.usage);
    return result;
  }

  async function summarize() {
    // Keep each assistant call and its matching tool result together.
    const latest = history.map((m) => m.role).lastIndexOf('user');
    const count = Math.min(history.length - 1, latest > 0 ? latest : Math.ceil(history.length / 2));
    if (count < 1) throw new Error('Context is too large. Try a shorter request or a larger model.');
    const result = await request('summary', history.slice(0, count));
    history.splice(0, count, { role: 'user', text: 'Earlier conversation summary: ' + result.text });
  }

  while (true) {
    const operation = status?.status === 'failed' ? 'repair' : steps === 6 ? 'finish' : 'step';
    if (operation === 'repair' && repairs === 3) {
      view.add({
        kind: 'notice',
        text:
          'Three repairs used. Compilation still fails.\n' +
          status!.diagnostics.map((d) => [d.path, d.line, d.message].filter(Boolean).join(':')).join('\n'),
      });
      return;
    }
    if (
      limit &&
      history.length > 2 &&
      JSON.stringify([docs, documentation, tree, history]).length / 4 >= limit * 0.8
    )
      await summarize();
    let response;
    try {
      response = await request(operation);
    } catch (error) {
      if (!(error instanceof ContextError)) throw error;
      await summarize();
      response = await request(operation);
    }
    const { text, calls } = response;
    if (!calls.length) {
      history.push({ role: 'assistant', text });
      if (operation === 'repair') {
        repairs++;
        continue;
      }
      if (operation === 'finish')
        view.add({
          kind: 'notice',
          text: 'Six tool steps used. Compilation: ' + (status?.status ?? 'not checked'),
        });
      return;
    }
    if (operation === 'repair') repairs++;
    else steps++;
    const exchange: Extract<Message, { role: 'exchange' }> = { role: 'exchange', text, calls: [] };
    let wrote = false;
    for (const call of calls) {
      signal.throwIfAborted();
      const write = call.name === 'applyChanges';
      if (
        seen.has(call.id) ||
        !allowed(mode, call.name) ||
        (write && wrote) ||
        operation === 'finish' ||
        (operation === 'repair' && !write)
      )
        throw new Error('Duplicate or disallowed tool call blocked.');
      seen.add(call.id);
      view.status(call.name);
      const before = write ? await snapshot(tree) : {};
      signal.throwIfAborted();
      const { result } = await executeEditorTool({ method: call.name, arguments: call.input, requestId: call.id });
      exchange.calls.push({ ...call, result });
      let detail = JSON.stringify({ input: call.input, result }, null, 2);
      let title = call.name + ' ' + (call.input.path ?? '');
      if (write) wrote = true;
      if (write && result.success) {
        const { changedPaths, sourceRevision } = result.data as MutationResult;
        tree = await files(signal);
        const after = await snapshot(changedPaths);
        title = 'Applied · ' + changedPaths.join(', ');
        detail = changedPaths.map((path) => createPatch(path, before[path] ?? '', after[path] ?? '')).join('\n');
        view.add({ kind: 'tool', title, text: detail });
        view.status('Checking compilation');
        status = await diagnostics(sourceRevision, signal);
        view.add({
          kind: 'tool',
          title: 'Compilation · ' + status.status,
          text: JSON.stringify(status.diagnostics, null, 2),
        });
      } else view.add({ kind: 'tool', title: (result.success ? '' : 'Failed · ') + title, text: detail });
    }
    history.push(exchange);
  }
}
