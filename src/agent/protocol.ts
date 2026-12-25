import { editorTools } from '../editor/editor-tools';

export type Mode = 'Build' | 'Plan' | 'Ask';
export type Call = { id: string; name: string; input: Record<string, unknown> };
export type Message =
  | { role: 'user' | 'assistant'; text: string }
  | { role: 'exchange'; text: string; calls: (Call & { result: unknown })[] };
export type Usage = { input?: number; output?: number };
export type Event =
  | { type: 'text'; text: string }
  | { type: 'call'; call: Call }
  | { type: 'done'; usage: Usage }
  | { type: 'error'; message: string; context: boolean };
export type Model = { id: string; limit?: number; input?: number; output?: number };
export type Settings = { url: string; key: string; model: string };
export const allowed = (mode: Mode, name: string) =>
  Object.hasOwn(editorTools, name) &&
  (editorTools[name as keyof typeof editorTools].readOnly || (mode === 'Build' && name === 'applyChanges'));
