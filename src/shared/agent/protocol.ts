import { z } from 'zod';
import { assertHomeFile } from '../page-source';
import { normalizeEditorPath, type FileOperation } from '../source-operations';
import { editorTools, matches } from './tool-definitions';

export type Mode = 'Build' | 'Plan' | 'Ask';
export type Call = { id: string; name: string; input: Record<string, unknown> };
export type Message =
  | { role: 'user' | 'assistant'; text: string }
  | { role: 'exchange'; text: string; calls: (Call & { result: unknown })[] };
export type Usage = { input?: number; output?: number };
export type Operation = 'step' | 'summary' | 'repair' | 'finish';
const generation = z.strictObject({
  text: z.string(),
  calls: z.array(
    z.object({
      id: z.string().trim().min(1),
      name: z.string(),
      input: z.record(z.string(), z.unknown()),
    }),
  ),
  usage: z
    .object({ input: z.int().nonnegative().optional(), output: z.int().nonnegative().optional() })
    .optional(),
});
export type Model = { id: string; limit?: number; input?: number; output?: number };
export type Settings = { url: string; model: string };
export const allowed = (mode: Mode, name: string) =>
  Object.hasOwn(editorTools, name) &&
  (editorTools[name as keyof typeof editorTools].readOnly || (mode === 'Build' && name === 'applyChanges'));

// Validate the whole batch before allowing even the first tool to run.
export function validateGeneration(
  value: unknown,
  mode: Mode,
  operation: Operation,
  seen = new Set<string>(),
) {
  const parsed = generation.safeParse(value);
  if (!parsed.success || (!parsed.data.text.trim() && !parsed.data.calls.length))
    throw new Error('Empty or invalid model response. No pending tools were executed.');
  let wrote = false;
  const ids = new Set<string>();
  for (const { id, name, input } of parsed.data.calls) {
    const write = name === 'applyChanges';
    if (
      seen.has(id) ||
      ids.has(id) ||
      !allowed(mode, name) ||
      (write && wrote) ||
      (operation !== 'step' && !(operation === 'repair' && write))
    )
      throw new Error('Duplicate or disallowed tool call blocked.');
    ids.add(id);
    if (!matches(input, editorTools[name as keyof typeof editorTools].inputSchema))
      throw new Error('Invalid tool arguments.');
    if (write) {
      wrote = true;
      for (const change of input.changes as FileOperation[]) {
        if (change.type === 'renameFile') {
          assertHomeFile(change.from, 'rename');
          assertHomeFile(change.to, 'rename');
        } else assertHomeFile(change.path, change.type === 'deleteFile' ? 'delete' : 'write');
      }
    } else if (input.path !== undefined) {
      normalizeEditorPath(input.path as string, name !== 'readFile');
    }
  }
  return parsed.data;
}

const totals = z.strictObject({
  input: z.int().nonnegative().nullable(),
  output: z.int().nonnegative().nullable(),
  cost: z.number().nonnegative().nullable(),
});
export type Totals = z.infer<typeof totals>;
const envelope = { state: z.string().min(1), usage: totals };
export const agentReply = z.union([
  generation.extend(envelope),
  z.strictObject({
    ...envelope,
    check: z.strictObject({ id: z.string().min(1), revision: z.string().min(1) }),
  }),
]);
