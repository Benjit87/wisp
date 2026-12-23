import { editorTools, executeEditorTool, type Schema } from '../editor/editor-tools';

type ModelContext = {
  registerTool(tool: {
    name: string; description: string; inputSchema: Schema; outputSchema?: Schema;
    annotations: {readOnlyHint: boolean; untrustedContentHint: boolean};
    execute(input: unknown): Promise<unknown>;
  }): unknown;
  waitForToolsUntil?(ready: Promise<unknown>): void;
};

let registration: Promise<void> | undefined;
export function registerWebMCP() {
  if (typeof document === 'undefined' || window.top !== window) return Promise.resolve();
  const modern = (document as Document & {modelContext?: ModelContext}).modelContext;
  const context = modern ?? (navigator as Navigator & {modelContext?: ModelContext}).modelContext;
  if (!context?.registerTool) return Promise.resolve();
  registration ??= Promise.all(Object.entries(editorTools).map(async ([name,tool]) => {
    await context.registerTool({
      name, description:tool.description, inputSchema:tool.inputSchema, outputSchema:tool.outputSchema,
      annotations:{readOnlyHint:tool.readOnly,untrustedContentHint:true},
      execute:async args => {
        const {result} = await executeEditorTool({requestId:crypto.randomUUID(),method:name,arguments:args ?? {}});
        return modern ? result : {content:[{type:'text',text:JSON.stringify(result)}]};
      },
    });
  })).then(() => {});
  context.waitForToolsUntil?.(registration);
  return registration;
}
