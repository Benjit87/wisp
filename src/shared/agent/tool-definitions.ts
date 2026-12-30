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

export type ToolDefinition = {
  description: string;
  inputSchema: Schema;
  outputSchema: Schema;
  readOnly: boolean;
};

export const editorTools = {
  listDir: {description:'List immediate files and subdirectories under home/.', inputSchema:object({path:text}, []), outputSchema:resultSchema(array(object({name:text,path:text,type:text}))), readOnly:true},
  readFile: {description:'Read the complete content of a workspace source file.', inputSchema:object({path:text}), outputSchema:resultSchema(object({path:text,content:text})), readOnly:true},
  exists: {description:'Check whether a workspace file or directory exists.', inputSchema:object({path:text}), outputSchema:resultSchema(object({exists:{type:'boolean'}})), readOnly:true},
  createFile: {description:'Create a new source file in home/ or design/theme.ts.', inputSchema:object({path:text,content:text}), outputSchema:resultSchema(mutationResult), readOnly:false},
  writeFile: {description:'Replace an existing source file with complete contents.', inputSchema:object({path:text,content:text}), outputSchema:resultSchema(mutationResult), readOnly:false},
  editFile: {description:'Replace one exact text match in an existing source file.', inputSchema:object({path:text,oldText:text,newText:text}), outputSchema:resultSchema(mutationResult), readOnly:false},
  renameFile: {description:'Rename or move a page-local source file.', inputSchema:object({from:text,to:text}), outputSchema:resultSchema(mutationResult), readOnly:false},
  deleteFile: {description:'Delete a page-local source file other than home/index.tsx.', inputSchema:object({path:text}), outputSchema:resultSchema(mutationResult), readOnly:false},
  searchFiles: {description:'Search source text and return matching paths and lines.', inputSchema:object({query:text,path:text},['query']), outputSchema:resultSchema(array(object({path:text,line:{type:'number'},text}))), readOnly:true},
  applyChanges: {description:'Apply an ordered batch of file changes atomically and schedule one compilation.', inputSchema:object({changes:fileChanges}), outputSchema:resultSchema(mutationResult), readOnly:false},
  getDiagnostics: {description:'Get the current Home compilation status and diagnostics.', inputSchema:object({}), outputSchema:resultSchema(diagnostics), readOnly:true},
} satisfies Record<string, ToolDefinition>;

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
