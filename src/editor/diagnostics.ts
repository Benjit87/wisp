export interface CompilationDiagnostic {
  message: string;
  severity: 'error' | 'warning';
  path?: string;
  line?: number;
  column?: number;
}

export interface CompilationStatus {
  status: 'idle' | 'pending' | 'compiling' | 'succeeded' | 'failed';
  sourceRevision?: string;
  diagnostics: CompilationDiagnostic[];
}

export function compilationError(error: unknown): CompilationDiagnostic {
  const message = String(error);
  const match = /(?:^|Error: )((?:home\/)[^:\n]+)(?::(\d+)(?::(\d+))?)?:\s*(.*)/s.exec(message);
  return {
    message: match?.[4] || message,
    severity: 'error',
    ...(match ? {path:match[1], ...(match[2] ? {line:Number(match[2])} : {}), ...(match[3] ? {column:Number(match[3])} : {})} : {}),
  };
}
