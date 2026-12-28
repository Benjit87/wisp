import '../compiler/libraries';
import type { SourceSnapshot } from '../../shared/source-operations';
import { compileBrowserPage } from '../compiler/workspaces';

export type Config = { mode: string; coreVersion: string };
export type CompileInput = { page: string; files: SourceSnapshot; coreVersion: string; sourceRevision: string };

export async function compileResponse(readJson: () => Promise<CompileInput>, config: Config) {
  if (config.mode !== 'indexeddb') return new Response('Source mode unavailable', { status: 404 });

  try {
    const { page, files, coreVersion, sourceRevision } = await readJson();
    if (coreVersion !== config.coreVersion) {
      return Response.json({ error: 'Core build changed; reload the application' }, { status: 409 });
    }
    const result = await compileBrowserPage(page, files, coreVersion);
    return Response.json({ ...result, sourceRevision, coreVersion });
  } catch (error) {
    return Response.json({ error: String(error) }, { status: 422 });
  }
}
