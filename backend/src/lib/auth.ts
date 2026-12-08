import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { one, query } from '../db/pool.js';
import { env } from '../env.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { hashPassword, randomToken, sha256 } from '../lib/password.js';
import { parseApiKey, safeEqual } from '../lib/tokens.js';
import { roleCan, type Role, type Scope } from '../lib/scopes.js';
import { getSettings } from '../lib/settings.js';
import { audit } from '../lib/audit.js';
import { consumeRateLimit } from '../lib/rate-limit.js';

export const SESSION_COOKIE = 'cdn_session';
export const CSRF_COOKIE = 'cdn_csrf';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
}

export interface AuthContext {
  user: AuthUser;
  via: 'session' | 'api';
  scopes: Scope[];
  sessionId?: string;
  sessionCsrf?: string;
  apiKeyId?: string;
  apiKeyName?: string;
  apiKeyRateLimit?: number | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

const lastSeenUpdates = new Map<string, number>();
const lastKeyUsage = new Map<string, number>();

function bearerToken(request: FastifyRequest): string | undefined {
  const header = request.headers.authorization;
  if (header?.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();
  const apiHeader = request.headers['x-api-key'];
  if (typeof apiHeader === 'string') return apiHeader.trim();
  return undefined;
}

async function resolveApiKey(request: FastifyRequest, plain: string): Promise<AuthContext | null> {
  const parsed = parseApiKey(plain);
  if (!parsed) return null;
  const settings = await getSettings();
  if (!settings.api.enabled) {
    throw forbidden('The API is disabled in the settings.');
  }
  const row = await one<{
    id: string;
    name: string;
    key_hash: string;
    scopes: Scope[];
    rate_limit_per_min: number | null;
    user_id: string;
    email: string;
    display_name: string;
    role: Role;
    is_active: boolean;
    expires_at: Date | null;
    revoked_at: Date | null;
  }>(
    `SELECT k.id, k.name, k.key_hash, k.scopes, k.rate_limit_per_min, u.id AS user_id, u.email,
            u.name AS display_name, u.role, u.is_active, k.expires_at, k.revoked_at
     FROM api_keys k JOIN users u ON u.id = k.user_id
     WHERE k.prefix = $1`,
    [parsed.prefix],
  );
  if (!row) return null;
  if (!safeEqual(row.key_hash, parsed.hash)) return null;
  if (row.revoked_at) throw unauthorized('This API key has been revoked.');
  if (row.expires_at && row.expires_at.getTime() <= Date.now()) throw unauthorized('This API key has expired.');
  if (!row.is_active) throw forbidden('The associated user is disabled.');

  const now = Date.now();
  const last = lastKeyUsage.get(row.id) ?? 0;
  if (now - last > 60_000) {
    lastKeyUsage.set(row.id, now);
    query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [row.id]).catch(() => undefined);
  }
  return {
    user: { id: row.user_id, email: row.email, name: row.display_name, role: row.role, isActive: true },
    via: 'api',
    scopes: row.scopes,
    apiKeyId: row.id,
    apiKeyName: row.name,
    apiKeyRateLimit: row.rate_limit_per_min,
  };
}

export async function authenticate(request: FastifyRequest): Promise<AuthContext | null> {
  if (request.auth) return request.auth;
  const apiToken = bearerToken(request);
  if (apiToken?.startsWith('cdn_')) {
    const context = await resolveApiKey(request, apiToken);
    if (!context) throw unauthorized('Invalid API key.');
    request.auth = context;
    return context;
  }

  const raw = request.cookies[SESSION_COOKIE];
  if (!raw) return null;
  const row = await one<{
    session_id: string;
    csrf_token: string;
    expires_at: Date;
    id: string;
    email: string;
    display_name: string;
    role: Role;
    is_active: boolean;
  }>(
    `SELECT s.id AS session_id, s.csrf_token, s.expires_at, u.id, u.email,
            u.name AS display_name, u.role, u.is_active
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1`,
    [sha256(raw)],
  );
  if (!row) return null;
  if (row.expires_at.getTime() <= Date.now()) {
    await query('DELETE FROM sessions WHERE id = $1', [row.session_id]);
    return null;
  }
  if (!row.is_active) throw forbidden('This user account is disabled.');

  const now = Date.now();
  if (now - (lastSeenUpdates.get(row.session_id) ?? 0) > 5 * 60_000) {
    lastSeenUpdates.set(row.session_id, now);
    query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [row.session_id]).catch(() => undefined);
  }

  const context: AuthContext = {
    user: { id: row.id, email: row.email, name: row.display_name, role: row.role, isActive: row.is_active },
    via: 'session',
    scopes: [],
    sessionId: row.session_id,
    sessionCsrf: row.csrf_token,
  };
  request.auth = context;
  return context;
}

export function requireCsrf(request: FastifyRequest): void {
  if (!request.auth || request.auth.via !== 'session') return;
  const method = request.method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return;
  const header = request.headers['x-csrf-token'];
  if (typeof header !== 'string' || !request.auth.sessionCsrf || !safeEqual(header, request.auth.sessionCsrf)) {
    throw forbidden('CSRF token is missing or invalid. Please reload the page.');
  }
}

interface GuardOptions {
  scope?: Scope;
  roles?: Role[];
  sessionOnly?: boolean;
  apiAllowed?: boolean;
}

export function guard(options: GuardOptions = {}): preHandlerAsyncHookHandler {
  return async (request, reply) => {
    const auth = await authenticate(request);
    if (!auth) throw unauthorized();
    if (options.sessionOnly && auth.via !== 'session') {
      throw forbidden('This route is only available to signed-in dashboard sessions.');
    }
    if (options.apiAllowed === false && auth.via === 'api') {
      throw forbidden('This route is not available via API keys.');
    }
    if (options.roles && !options.roles.includes(auth.user.role)) {
      throw forbidden('Your role does not allow this action.');
    }
    if (options.scope) {
      const allowed =
        auth.via === 'api' ? auth.scopes.includes(options.scope) : roleCan(auth.user.role, options.scope);
      if (!allowed) throw forbidden(`Missing scope: ${options.scope}`);
    }
    if (auth.via === 'api') {
      const settings = await getSettings();
      const limit = auth.apiKeyRateLimit ?? settings.api.defaultRateLimit;
      const result = await consumeRateLimit(`api:${auth.apiKeyId}`, limit, 60);
      reply.header('RateLimit-Limit', String(result.limit));
      reply.header('RateLimit-Remaining', String(result.remaining));
      reply.header('RateLimit-Reset', String(result.resetSeconds));
      if (!result.allowed) {
        reply.header('Retry-After', String(result.resetSeconds));
        throw Object.assign(new Error('Rate limit reached. Please try again later.'), {
          statusCode: 429,
          code: 'rate_limited',
        });
      }
    }
    requireCsrf(request);
  };
}

export function setSessionCookies(reply: FastifyReply, token: string, csrf: string, maxAgeSeconds: number): void {
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    maxAge: maxAgeSeconds,
  });
  reply.setCookie(CSRF_COOKIE, csrf, {
    path: '/',
    httpOnly: false,
    sameSite: 'lax',
    secure: env.cookieSecure,
    maxAge: maxAgeSeconds,
  });
}

export function clearSessionCookies(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
  reply.clearCookie(CSRF_COOKIE, { path: '/' });
}

export async function createSession(
  reply: FastifyReply,
  request: FastifyRequest,
  user: AuthUser,
  durationHours: number,
): Promise<string> {
  const token = randomToken(32);
  const csrf = randomToken(24);
  const expiresAt = new Date(Date.now() + durationHours * 3600 * 1000);
  await query(
    `INSERT INTO sessions (user_id, token_hash, csrf_token, ip, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [user.id, sha256(token), csrf, request.ip, request.headers['user-agent']?.slice(0, 300) ?? null, expiresAt],
  );
  setSessionCookies(reply, token, csrf, durationHours * 3600);
  return csrf;
}

export async function destroySession(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.auth?.sessionId) {
    await query('DELETE FROM sessions WHERE id = $1', [request.auth.sessionId]);
  }
  const raw = request.cookies[SESSION_COOKIE];
  if (raw) await query('DELETE FROM sessions WHERE token_hash = $1', [sha256(raw)]);
  clearSessionCookies(reply);
}

export async function loginRateLimit(request: FastifyRequest, limit: number): Promise<void> {
  const result = await consumeRateLimit(`login:${request.ip}`, limit, 300);
  if (!result.allowed) {
    throw Object.assign(new Error('Too many login attempts. Please try again in a few minutes.'), {
      statusCode: 429,
      code: 'rate_limited',
    });
  }
}

export async function bootstrapAdmin(): Promise<void> {
  const result = await one<{ count: number }>('SELECT count(*)::int AS count FROM users');
  if ((result?.count ?? 0) > 0) return;
  const password = env.adminPassword || randomToken(18);
  const hash = await hashPassword(password);
  const created = await one<{ id: string; email: string }>(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, 'admin')
     RETURNING id, email`,
    [env.adminEmail, env.adminName, hash],
  );
  await audit({ id: created?.id, label: 'system' }, 'user.bootstrap', {
    targetType: 'user',
    targetId: created?.id,
    meta: { email: env.adminEmail, generated: !env.adminPassword },
  });
  if (!env.adminPassword) {
    console.warn('='.repeat(72));
    console.warn('  Initial admin password (ADMIN_PASSWORD was not set):');
    console.warn(`  ${password}`);
    console.warn('  Change it after the first login.');
    console.warn('='.repeat(72));
  }
}

export function startSessionCleanup(): NodeJS.Timeout {
  const timer = setInterval(() => {
    query('DELETE FROM sessions WHERE expires_at < now()').catch(() => undefined);
  }, 60 * 60 * 1000);
  timer.unref();
  return timer;
}
