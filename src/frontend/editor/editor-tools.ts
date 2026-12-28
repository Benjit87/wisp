import { editorAPI, type EditorResult } from './editor-api';
import type { FileOperation } from '../../shared/source-operations';
import { editorTools as definitions, matches, type ToolDefinition } from '../../shared/agent/tool-definitions';
export type { Schema } from '../../shared/agent/tool-definitions';

type Tool = ToolDefinition & {
  invoke(args: Record<string, unknown>): Promise<EditorResult<unknown>>;
};

export const editorTools = {
  listDir: { ...definitions.listDir, invoke:args=>editorAPI.listDir(args.path as string | undefined)},
  readFile: { ...definitions.readFile, invoke:args=>editorAPI.readFile(args.path as string)},
  exists: { ...definitions.exists, invoke:args=>editorAPI.exists(args.path as string)},
  createFile: { ...definitions.createFile, invoke:args=>editorAPI.createFile(args.path as string,args.content as string)},
  writeFile: { ...definitions.writeFile, invoke:args=>editorAPI.writeFile(args.path as string,args.content as string)},
  editFile: { ...definitions.editFile, invoke:args=>editorAPI.editFile(args.path as string,args.oldText as string,args.newText as string)},
  renameFile: { ...definitions.renameFile, invoke:args=>editorAPI.renameFile(args.from as string,args.to as string)},
  deleteFile: { ...definitions.deleteFile, invoke:args=>editorAPI.deleteFile(args.path as string)},
  searchFiles: { ...definitions.searchFiles, invoke:args=>editorAPI.searchFiles(args.query as string,args.path as string | undefined)},
  applyChanges: { ...definitions.applyChanges, invoke:args=>editorAPI.applyChanges(args.changes as FileOperation[])},
  getDiagnostics: { ...definitions.getDiagnostics, invoke:()=>editorAPI.getDiagnostics()},
} satisfies Record<keyof typeof definitions, Tool>;

export interface EditorToolRequest { requestId: string; method: string; arguments: unknown }

export async function executeEditorTool(request: EditorToolRequest): Promise<{requestId: string; result: EditorResult<unknown>}> {
  const requestId = typeof request?.requestId === 'string' ? request.requestId : '';
  const invalid = (code: string, message: string) => ({requestId, result:{success:false as const,error:{code,message}}});
  if (!requestId) return invalid('INVALID_REQUEST','requestId is required');
  if (!Object.hasOwn(editorTools,request.method)) return invalid('UNKNOWN_METHOD','Unknown editor tool: ' + request.method);
  const tool: Tool = editorTools[request.method as keyof typeof editorTools];
  if (!matches(request.arguments,tool.inputSchema)) return invalid('INVALID_ARGUMENT','Arguments do not match ' + request.method + ' input schema');
  return {requestId,result:await tool.invoke(request.arguments as Record<string,unknown>)};
}

// The transport receives requests for a particular browser context and returns the correlated response.
export async function dispatchEditorToolMessage(message: string, send: (response: string) => void | Promise<void>) {
  let request: EditorToolRequest;
  try { request = JSON.parse(message); }
  catch { await send(JSON.stringify({requestId:'', result:{success:false,error:{code:'INVALID_REQUEST',message:'Invalid JSON tool request'}}})); return; }
  await send(JSON.stringify(await executeEditorTool(request)));
}
