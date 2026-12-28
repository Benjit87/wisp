import { z } from 'zod';

const encoder = new TextEncoder();
const cookieName = 'wisp_agent';
const lifetime = 24 * 60 * 60 * 1000;
const apiKey = z
  .string()
  .min(1)
  .max(2048)
  .regex(/^[!-~]+$/);
export const credentialRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('disconnect') }),
  z.strictObject({ action: z.literal('status'), url: z.string() }),
  z.strictObject({ action: z.literal('connect'), url: z.string(), key: apiKey }),
]);

export async function deriveAgentKey(secret: string, purpose: 'credential' | 'state') {
  const root = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
  const params = {
    name: 'HKDF',
    hash: 'SHA-256',
    salt: encoder.encode('wisp-agent'),
    info: encoder.encode('v1/' + purpose),
  };
  return purpose === 'credential'
    ? crypto.subtle.deriveKey(params, root, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    : crypto.subtle.deriveKey(params, root, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, [
        'sign',
        'verify',
      ]);
}

export function connectionStatus(connected: boolean, secure: boolean, value?: string) {
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  if (value !== undefined) {
    const flags = '; Path=/__agent; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '');
    headers.set('Set-Cookie', cookieName + '=' + value + flags + (value ? '' : '; Max-Age=0'));
  }
  return Response.json({ connected }, { headers });
}

export async function sealCredential(secret: string, baseURL: string, key: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = encoder.encode(JSON.stringify({ key, expires: Date.now() + lifetime }));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(baseURL) },
    await deriveAgentKey(secret, 'credential'),
    payload,
  );
  return 'v1.' + btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)));
}

export async function readCredential(request: Request, secret: string, baseURL: string) {
  const entries = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.startsWith(cookieName + '='));
  if (entries.length !== 1) return;
  const value = entries[0].slice(cookieName.length + 1);
  if (!value.startsWith('v1.') || value.length > 4000) return;
  try {
    const binary = atob(value.slice(3));
    if (btoa(binary) !== value.slice(3)) return;
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: encoder.encode(baseURL) },
      await deriveAgentKey(secret, 'credential'),
      bytes.slice(12),
    );
    const { key, expires } = JSON.parse(new TextDecoder().decode(plaintext));
    if (Number.isSafeInteger(expires) && expires > Date.now()) return apiKey.parse(key);
  } catch {
    // Invalid, corrupted and rotated credentials share the same reconnect flow.
  }
}
