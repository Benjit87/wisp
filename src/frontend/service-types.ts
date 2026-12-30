import type { EditorWorkspace } from './editor/workspace';
import type { PageUpdate } from './runtime/hmr-client';
import type { PageRoute } from '../shared/pages/registry';
import type { SourceSnapshot } from '../shared/source-operations';
import type { CompilationStatus } from '../shared/diagnostics';

export interface Services {
  routes: { home: '/'; editor: '/editor'; chat: '/chat'; login?: '/login'; backoffice?: '/backoffice'; design?: '/design-system' };
  workspace(
    status: (message: string) => void,
    change: (before: SourceSnapshot, after: SourceSnapshot) => void
  ): EditorWorkspace;
  editor?(workspace: EditorWorkspace, refresh: () => void): void;
  diagnostics(workspace: EditorWorkspace): Promise<CompilationStatus>;
  load(page: string): Promise<{ url?: string; error?: string }>;
  prepare?(): Promise<void>;
  subscribe(
    update: (event: PageUpdate) => Promise<void>,
    registry: (pages: PageRoute[]) => void,
    error: (message: string) => void
  ): () => void;
  monitor?(setConnected: (available: boolean) => void): (() => void) | undefined;
}
