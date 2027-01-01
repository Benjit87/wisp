import { contextHeaders } from '../context';
import { createPatch } from 'diff';
import { editorAPI, type MutationResult } from '../editor/editor-api';
import { executeEditorTool } from '../editor/editor-tools';

import {
  validateGeneration,
  agentReply,
  type Model,
  type Mode,
  type Settings,
  type Totals,
} from '../../shared/agent/protocol';

export class Reconnect extends Error {}

export function post(settings: Settings, body: object, signal: AbortSignal, path = '/__agent') {
  return send(path, { url: settings.url, model: settings.model, ...body }, signal);
}
export async function credential(
  body:
    | { action: 'connect'; url: string; key: string }
    | { action: 'status'; url: string }
    | { action: 'disconnect' },
  signal?: AbortSignal,
): Promise<boolean> {
  const response = await send('/__agent/credentials', body, signal);
  const result = await response.json();
  if (typeof result.connected !== 'boolean') throw Error('Invalid connection response.');
  return result.connected;
}
async function send(path: string, body: object, signal?: AbortSignal) {
  const response = await fetch(path, {
    method: 'POST',
    signal,
    headers: {
      ...contextHeaders,
      'Content-Type': 'application/json',
    },
    credentials: 'same-origin',
    redirect: 'error',
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    if (response.status === 401) throw new Reconnect('Reconnect your provider to continue.');
    const failure = await response.json().catch(() => null);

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
  if (path === 'home') {
    const shared = await editorAPI.exists('design/theme.ts');
    if (shared.success && shared.data.exists) paths.push('design/theme.ts');
  }
  return paths;
}

async function snapshot(paths: string[], signal: AbortSignal) {
  const sources: Record<string, string> = {};
  for (const path of paths) {
    signal.throwIfAborted();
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
  usage: (usage: Totals) => void;
  status: (value: string) => void;
};

export async function run(
  conversation: { current?: string },
  prompt: string,
  mode: Mode,
  settings: Settings,
  info: Model | undefined,
  signal: AbortSignal,
  view: View,
) {
  const seen = new Set<string>();
  const docs = await fetch('/llms.txt', { signal }).then((res) => (res.ok ? res.text() : ''));
  let tree = await files(signal);
  const documentation = await snapshot(
    tree.filter((path) => /\.mdx?$/i.test(path)),
    signal,
  );
  if (contextHeaders['X-Wisp-Context']?.startsWith('overlay.')) {
    const shared = await fetch('/__shared-components', { headers: contextHeaders, signal });
    if (!shared.ok) throw Error('Shared components unavailable');
    Object.assign(documentation, await shared.json());
  }
  let request: object = {
    state: conversation.current,
    prompt,
    mode,
    info,
    workspace: { docs, documentation, tree },
  };
  while (true) {
    signal.throwIfAborted();
    view.status('Thinking');
    const response = await post(settings, request, signal);
    const body = await response.json();
    signal.throwIfAborted();
    const reply = agentReply.parse(body);
    const { state, usage } = reply;
    if ('check' in reply) {
      const { id, revision } = reply.check;
      if (mode !== 'Build' || seen.has(id)) throw Error('Unexpected diagnostic request.');
      seen.add(id);
      view.status('Checking compilation');
      try {
        const status = await diagnostics(revision, signal);
        const sources = await snapshot(tree, signal);
        const current = await editorAPI.getDiagnostics();
        if (
          !current.success ||
          current.data.sourceRevision !== revision ||
          Object.keys(sources).length !== tree.length
        )
          throw Error('Revision mismatch');
        signal.throwIfAborted();
        request = {
          state,
          check: {
            id,
            sourceRevision: revision,
            status: status.status,
            diagnostics: status.diagnostics,
            sources,
          },
        };
        view.add({
          kind: 'tool',
          title: 'Compilation · ' + status.status,
          text: JSON.stringify(status.diagnostics, null, 2),
        });
      } catch {
        signal.throwIfAborted();
        request = { state, check: { id, error: 'Revision unavailable' } };
      }
      continue;
    }
    const { text, calls } = validateGeneration({ text: reply.text, calls: reply.calls }, mode, 'step', seen);
    view.usage(usage);
    if (text) view.add({ kind: 'assistant', text });
    if (!calls.length) {
      conversation.current = state;
      return;
    }
    const results = [];
    for (const call of calls) {
      signal.throwIfAborted();
      const write = call.name === 'applyChanges';
      seen.add(call.id);
      view.status(call.name);
      const before = write ? await snapshot(tree, signal) : {};
      signal.throwIfAborted();
      const { result } = await executeEditorTool({
        method: call.name,
        arguments: call.input,
        requestId: call.id,
      });
      signal.throwIfAborted();
      results.push({ id: call.id, result });
      let detail = JSON.stringify({ input: call.input, result }, null, 2);
      let title = call.name + ' ' + (call.input.path ?? '');
      if (write && result.success) {
        const { changedPaths } = result.data as MutationResult;
        tree = await files(signal);
        const after = await snapshot(changedPaths, signal);
        title = 'Applied · ' + changedPaths.join(', ');
        detail = changedPaths
          .map((path) => createPatch(path, before[path] ?? '', after[path] ?? ''))
          .join('\n');
        view.add({ kind: 'tool', title, text: detail });
      } else view.add({ kind: 'tool', title: (result.success ? '' : 'Failed · ') + title, text: detail });
    }

    request = { state, results };
  }
}
