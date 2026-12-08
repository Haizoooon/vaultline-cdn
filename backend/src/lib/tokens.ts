import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../env.js';

const baseKey = Buffer.from(env.appSecret, 'utf8');

function hmac(scope: string, payload: string): string {
  return createHmac('sha256', baseKey).update(`${scope}:${payload}`).digest('base64url');
}

/**
 * Signed CDN URL: ?exp=<unix seconds>&sig=<hmac>. The signature binds the
 * decoded public path and the expiry. Constant-time comparison.
 */
export function signPath(path: string, ttlSeconds: number): { exp: number; sig: string } {
  const exp = Math.floor(Date.now() / 1000) + Math.max(30, ttlSeconds);
  return { exp, sig: hmac('cdn-url', `${path}:${exp}`) };
}

export function verifySignedPath(path: string, expRaw: string | undefined, sig: string | undefined): boolean {
  if (!expRaw || !sig) return false;
  const exp = Number.parseInt(expRaw, 10);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = hmac('cdn-url', `${path}:${exp}`);
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** API key: cdn_<prefix>_<secret>, only prefix + hash are stored. */
export function generateApiKey(): { plain: string; prefix: string; hash: string } {
  const prefix = randomBytes(6).toString('hex');
  const secret = randomBytes(24).toString('base64url');
  const plain = `cdn_${prefix}_${secret}`;
  return { plain, prefix, hash: hashApiKey(plain) };
}

export function hashApiKey(plain: string): string {
  return createHmac('sha256', baseKey).update(`api-key:${plain}`).digest('hex');
}

export function parseApiKey(header: string | undefined): { prefix: string; hash: string } | null {
  if (!header) return null;
  const match = /^cdn_([a-f0-9]{12})_[A-Za-z0-9_-]{20,}$/.exec(header.trim());
  if (!match?.[1]) return null;
  return { prefix: match[1], hash: hashApiKey(header.trim()) };
}

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
