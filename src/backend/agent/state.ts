import { deriveAgentKey } from './credentials';
import { z } from 'zod';
import type { Call, Message, Mode, Model } from '../../shared/agent/protocol';

const text = z.string().min(1);
const files = z.record(z.string(), z.string());
const connection = { url: text, model: text };
const metadata = z.number().nonnegative().optional();
export const submission = z.union([
  z.strictObject({
    ...connection,
    state: text.optional(),
    mode: z.enum(['Ask', 'Build', 'Plan']),
    prompt: text,
    workspace: z.strictObject({ docs: z.string(), documentation: files, tree: z.array(text) }),
    info: z.object({ id: text, limit: metadata, input: metadata, output: metadata }).optional(),
  }),
  z.strictObject({
    ...connection,
    state: text,
    results: z
      .array(
        z.strictObject({
          id: text,
          result: z.discriminatedUnion('success', [
            z.object({ success: z.literal(true), data: z.json() }),
            z.object({ success: z.literal(false), error: z.json() }),
          ]),
        }),
      )
      .min(1),
  }),
  z.strictObject({
    ...connection,
    state: text,
    check: z
      .strictObject({
        id: text,
        sourceRevision: text,
        status: z.enum(['succeeded', 'failed']),
        diagnostics: z.array(
          z.object({ path: z.string().optional(), line: z.number().optional(), message: z.string() }),
        ),
        sources: files,
      })
      .or(z.strictObject({ id: text, error: text })),
  }),
]);
type RequestData = z.infer<typeof submission>;
export type Check = Extract<RequestData, { check: unknown }>['check'];
export type Run = {
  model: string;
  provider: string;
  info?: Model;
  mode: Mode;
  workspace: Extract<RequestData, { workspace: unknown }>['workspace'];
  summarized?: boolean;
  steps: number;
  repairs: number;
  seen: string[];
  pending?: { text: string; calls: Call[] };
  check?: { id: string; revision: string };
  status?: Exclude<Check, { error: string }>;
};
export type State = {
  version: 1;
  messages: Message[];
  usage: { input: number | null; output: number | null; cost: number | null };
  run?: Run;
};

const encoder = new TextEncoder();
export async function signer(secret: string) {
  const key = await deriveAgentKey(secret, 'state');
  return {
    async seal(state: State) {
      const payload = JSON.stringify(state);
      const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
      return btoa(String.fromCharCode(...new Uint8Array(signature))) + '.' + payload;
    },
    async open(value: string): Promise<State> {
      if (value[44] !== '.') throw Error();
      const signature = Uint8Array.from(atob(value.slice(0, 44)), (c) => c.charCodeAt(0));
      const payload = value.slice(45);
      if (!(await crypto.subtle.verify('HMAC', key, signature, encoder.encode(payload)))) throw Error();
      const state = JSON.parse(payload);
      // Only this service signs the versioned payload.
      if (state.version !== 1 || !Array.isArray(state.messages) || !state.usage) throw Error();
      return state;
    },
  };
}
