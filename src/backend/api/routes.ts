import { compileResponse, type CompileInput, type Config } from './compile';

export function isApiRoute(path: string) {
  return path === '/__compile-page';
}

export async function handleApi(
  method: string | undefined, readJson: () => Promise<CompileInput>, config: Config,
) {
  if (method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  return compileResponse(readJson, config);
}
