import { compileResponse, type CompileInput, type Config } from './compile';

export function isApiRoute(path: string) {
  return path === '/__health' || path === '/__compile-page';
}

export async function handleApi(
  path: string, method: string | undefined, readJson: () => Promise<CompileInput>, config: Config,
) {
  const health = path === '/__health';
  const allowed = health ? 'GET' : 'POST';
  if (method !== allowed) return new Response(null, { status: 405, headers: { Allow: allowed } });
  if (health) return Response.json(config, { headers: { 'Cache-Control': 'no-store' } });
  return compileResponse(readJson, config);
}
