import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, query } from '../db/pool.js';
import {
  createSession,
  destroySession,
  guard,
  loginRateLimit,
  requireCsrf,
} from '../lib/auth.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { getSettings } from '../lib/settings.js';
import { scopesForRole, type Role } from '../lib/scopes.js';
import { parseBody } from '../lib/validate.js';
import { AppError, unauthorized } from '../lib/errors.js';
import { audit } from '../lib/audit.js';

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  password: z.string().min(1).max(512),
});

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(512),
  newPassword: z.string().min(10, 'The new password must be at least 10 characters long.').max(512),
});

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  is_active: boolean;
  password_hash: string;
}

function publicUser(user: { id: string; email: string; name: string; role: Role; isActive: boolean }) {
  return { id: user.id, email: user.email, name: user.name, role: user.role, isActive: user.isActive };
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/auth/login', async (request, reply) => {
    const settings = await getSettings();
    await loginRateLimit(request, settings.security.loginRateLimit);
    const body = parseBody(loginSchema, request.body);
    const user = await one<UserRow>(
      `SELECT id, email, name, role, is_active, password_hash FROM users WHERE email = $1`,
      [body.email.toLowerCase()],
    );
    const valid = user ? await verifyPassword(body.password, user.password_hash) : false;
    if (!user || !valid) {
      await audit({ id: user?.id ?? null, label: body.email }, 'auth.login.failed', {
        ip: request.ip,
        meta: { email: body.email },
      });
      throw new AppError(401, 'invalid_credentials', 'Email or password is incorrect.');
    }
    if (!user.is_active) throw new AppError(403, 'inactive', 'This user account is disabled.');

    await query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    const csrfToken = await createSession(reply, request, {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      isActive: true,
    }, settings.security.sessionHours);
    await audit({ id: user.id, label: user.email }, 'auth.login', { ip: request.ip });

    return reply.send({
      user: publicUser({ ...user, isActive: true }),
      csrfToken,
      scopes: scopesForRole(user.role),
    });
  });

  app.post('/auth/logout', { preHandler: guard() }, async (request, reply) => {
    await destroySession(request, reply);
    if (request.auth) {
      await audit({ id: request.auth.user.id, label: request.auth.user.email }, 'auth.logout', { ip: request.ip });
    }
    return reply.send({ ok: true });
  });

  app.get('/auth/me', { preHandler: guard() }, async (request) => {
    const auth = request.auth!;
    const session = auth.sessionId
      ? await one<{ csrf_token: string; expires_at: Date }>('SELECT csrf_token, expires_at FROM sessions WHERE id = $1', [auth.sessionId])
      : null;
    return {
      user: publicUser(auth.user),
      via: auth.via,
      scopes: auth.via === 'api' ? auth.scopes : scopesForRole(auth.user.role),
      csrfToken: session?.csrf_token ?? null,
      sessionExpiresAt: session?.expires_at.toISOString() ?? null,
      apiKeyName: auth.apiKeyName ?? null,
    };
  });

  app.post('/auth/password', { preHandler: guard({ sessionOnly: true }) }, async (request, reply) => {
    requireCsrf(request);
    const body = parseBody(passwordSchema, request.body);
    const user = await one<UserRow>('SELECT id, email, name, role, is_active, password_hash FROM users WHERE id = $1', [
      request.auth!.user.id,
    ]);
    if (!user || !(await verifyPassword(body.currentPassword, user.password_hash))) {
      throw new AppError(400, 'invalid_password', 'The current password is incorrect.');
    }
    const hash = await hashPassword(body.newPassword);
    await query('UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2', [hash, user.id]);
    await query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [user.id, request.auth!.sessionId ?? '']);
    await audit({ id: user.id, label: user.email }, 'auth.password.changed', { ip: request.ip });
    return reply.send({ ok: true });
  });
}
