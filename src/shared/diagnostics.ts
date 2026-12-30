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
  const match = /(?:^|Error: )((?:home\/|design\/)[^:\n]+)(?::(\d+)(?::(\d+))?)?:\s*(.*)/s.exec(message);
  return {
    message: match?.[4] || message,
    severity: 'error',
    ...(match ? {path:match[1], ...(match[2] ? {line:Number(match[2])} : {}), ...(match[3] ? {column:Number(match[3])} : {})} : {}),
  };
}

// Theme errors are reported to editing tools but still allow the page to render with inherited values.
export function compiledStatus(sourceRevision: string, errors: string[] = []): CompilationStatus {
  return { status: errors.length ? 'failed' : 'succeeded', sourceRevision, diagnostics: errors.map(compilationError) };
}
