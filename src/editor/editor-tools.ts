import { editorAPI, type EditorResult } from './editor-api';
import type { FileOperation } from './source-operations';

export type Schema = {
  type?: 'object' | 'string' | 'number' | 'boolean' | 'array';
  const?: string | boolean;
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: Schema;
  oneOf?: Schema[];
};

const text: Schema = {type:'string'};
const object = (properties: Record<string, Schema>, required = Object.keys(properties)): Schema =>
  ({type:'object', properties, required, additionalProperties:false});
const array = (items: Schema): Schema => ({type:'array', items});
const resultSchema = (data: Schema): Schema => ({
  oneOf:[
    object({success:{const:true},data}),
    object({success:{const:false},error:object({code:text,message:text,path:text},['code','message'])}),
  ],
});
const mutationResult = object({changedPaths:array(text),sourceRevision:text});
const fileChanges = array({oneOf:[
  object({type:{const:'createFile'},path:text,content:text}),
  object({type:{const:'writeFile'},path:text,content:text}),
  object({type:{const:'editFile'},path:text,oldText:text,newText:text}),
  object({type:{const:'renameFile'},from:text,to:text}),
  object({type:{const:'deleteFile'},path:text}),
]});
const diagnostics = object({
  status:text,
  sourceRevision:text,
  diagnostics:array(object({message:text,severity:text,path:text,line:{type:'number'},column:{type:'number'}}, ['message','severity'])),
},['status','diagnostics']);

type Tool = {
  description: string;
  inputSchema: Schema;
  outputSchema: Schema;
  readOnly: boolean;
  invoke(args: Record<string, unknown>): Promise<EditorResult<unknown>>;
};

export const editorTools = {
  listDir: {description:'List immediate files and subdirectories under home/.', inputSchema:object({path:text}, []), outputSchema:resultSchema(array(object({name:text,path:text,type:text}))), readOnly:true, invoke:args=>editorAPI.listDir(args.path as string | undefined)},
  readFile: {description:'Read the complete content of a workspace source file.', inputSchema:object({path:text}), outputSchema:resultSchema(object({path:text,content:text})), readOnly:true, invoke:args=>editorAPI.readFile(args.path as string)},
  exists: {description:'Check whether a workspace file or directory exists.', inputSchema:object({path:text}), outputSchema:resultSchema(object({exists:{type:'boolean'}})), readOnly:true, invoke:args=>editorAPI.exists(args.path as string)},
  createFile: {description:'Create a new source file in home/.', inputSchema:object({path:text,content:text}), outputSchema:resultSchema(mutationResult), readOnly:false, invoke:args=>editorAPI.createFile(args.path as string,args.content as string)},
  writeFile: {description:'Replace an existing source file with complete contents.', inputSchema:object({path:text,content:text}), outputSchema:resultSchema(mutationResult), readOnly:false, invoke:args=>editorAPI.writeFile(args.path as string,args.content as string)},
  editFile: {description:'Replace one exact text match in an existing source file.', inputSchema:object({path:text,oldText:text,newText:text}), outputSchema:resultSchema(mutationResult), readOnly:false, invoke:args=>editorAPI.editFile(args.path as string,args.oldText as string,args.newText as string)},
  renameFile: {description:'Rename or move a page-local source file.', inputSchema:object({from:text,to:text}), outputSchema:resultSchema(mutationResult), readOnly:false, invoke:args=>editorAPI.renameFile(args.from as string,args.to as string)},
  deleteFile: {description:'Delete a page-local source file other than home/index.tsx.', inputSchema:object({path:text}), outputSchema:resultSchema(mutationResult), readOnly:false, invoke:args=>editorAPI.deleteFile(args.path as string)},
  searchFiles: {description:'Search source text and return matching paths and lines.', inputSchema:object({query:text,path:text},['query']), outputSchema:resultSchema(array(object({path:text,line:{type:'number'},text}))), readOnly:true, invoke:args=>editorAPI.searchFiles(args.query as string,args.path as string | undefined)},
  applyChanges: {description:'Apply an ordered batch of file changes atomically and schedule one compilation.', inputSchema:object({changes:fileChanges}), outputSchema:resultSchema(mutationResult), readOnly:false, invoke:args=>editorAPI.applyChanges(args.changes as FileOperation[])},
  getDiagnostics: {description:'Get the current Home compilation status and diagnostics.', inputSchema:object({}), outputSchema:resultSchema(diagnostics), readOnly:true, invoke:()=>editorAPI.getDiagnostics()},
} satisfies Record<string, Tool>;

export function matches(value: unknown, schema: Schema): boolean {
  if (schema.oneOf) return schema.oneOf.filter(option => matches(value, option)).length === 1;
  if (schema.const !== undefined) return value === schema.const;
  if (schema.type === 'array') return Array.isArray(value) && !!schema.items && value.every(item => matches(item,schema.items!));
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const args = value as Record<string,unknown>;
    const properties = schema.properties ?? {};
    return (schema.required ?? []).every(key => Object.hasOwn(args,key)) &&
      Object.entries(args).every(([key,item]) => Object.hasOwn(properties,key) && matches(item,properties[key]));
  }
  return typeof value === schema.type;
}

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
