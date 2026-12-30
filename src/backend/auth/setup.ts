import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DB } from '../database/store';
import { addUser, empty } from '../users/user';

export function development(env: NodeJS.ProcessEnv) {
  const keys = ['WISP_DEV_USERNAME', 'WISP_DEV_PASSWORD', 'WISP_DEV_AUTO_LOGIN'];
  const configured = keys.filter(key => env[key] !== undefined);
  if (!configured.length) return;
  if (env.npm_lifecycle_event !== 'dev' || env.NODE_ENV === 'production')
    throw new Error('Development settings forbidden here: ' + configured.join(', '));
  const { WISP_DEV_USERNAME: name, WISP_DEV_PASSWORD: password, WISP_DEV_AUTO_LOGIN: auto } = env;
  if (name === undefined && password === undefined && auto !== 'true') return;
  if (!name || !password) throw new Error('Set both WISP_DEV_USERNAME and WISP_DEV_PASSWORD');
  return { name, password, auto: auto === 'true' };
}

export function localRequest(req: IncomingMessage) {
  return req.socket.remoteAddress === '127.0.0.1' &&
    /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '') &&
    !Object.keys(req.headers).some(key => key === 'forwarded' || key.startsWith('x-forwarded-'));
}

export async function setup(db: DB, dev: ReturnType<typeof development>) {
  if (!empty(db)) return;
  if (dev) {
    await addUser(db, dev.name, dev.password, () => empty(db));
    return;
  }
  const token = randomBytes(32).toString('hex');
  console.log('Wisp setup token: ' + token);
  return token;
}
