import { createPatch } from 'diff';
import { editorAPI, type MutationResult } from '../editor/editor-api';
import { executeEditorTool } from '../editor/editor-tools';
import type { CompilationStatus } from '../../shared/diagnostics';
import {
  validateGeneration,
  type Operation,
  type Message,
  type Mode,
  type Settings,
  type Usage,
} from '../../shared/agent/protocol';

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
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    if (failure?.context === true) throw new ContextError(failure.error);
    throw new Error(failure?.error || 'Wisp backend unavailable.');
  }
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
  usage: (usage: Usage) => void;
  status: (value: string) => void;
};
class ContextError extends Error {}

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
    const body = await response.json().catch(() => null);
    signal.throwIfAborted();
    const result = validateGeneration(body, mode, operation, seen);
    if (!summary && result.text) view.add({ kind: 'assistant', text: result.text });
    view.usage(result.usage ?? {});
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
    for (const call of calls) {
      signal.throwIfAborted();
      const write = call.name === 'applyChanges';
      seen.add(call.id);
      view.status(call.name);
      const before = write ? await snapshot(tree) : {};
      signal.throwIfAborted();
      const { result } = await executeEditorTool({ method: call.name, arguments: call.input, requestId: call.id });
      exchange.calls.push({ ...call, result });
      let detail = JSON.stringify({ input: call.input, result }, null, 2);
      let title = call.name + ' ' + (call.input.path ?? '');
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
