import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { many, one, query } from '../db/pool.js';
import { guard } from '../lib/auth.js';
import { hashPassword } from '../lib/password.js';
import { AppError, conflict, notFound } from '../lib/errors.js';
import { parseBody } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { scopesForRole, type Role } from '../lib/scopes.js';
import { getSettings } from '../lib/settings.js';

const roleSchema = z.enum(['admin', 'editor', 'viewer']);

const createUserSchema = z.object({
  email: z.string().trim().email().max(254),
  name: z.string().trim().min(1).max(120),
  password: z.string().min(10, 'Password must be at least 10 characters long.').max(512),
  role: roleSchema.default('editor'),
  storageQuotaBytes: z.number().int().min(0).nullable().optional(),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  role: roleSchema.optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(10).max(512).optional(),
  storageQuotaBytes: z.number().int().min(0).nullable().optional(),
});

async function activeAdminCount(excludeId?: string): Promise<number> {
  const row = await one<{ count: number }>(
    `SELECT count(*)::int AS count FROM users WHERE role = 'admin' AND is_active = true AND ($1::uuid IS NULL OR id <> $1)`,
    [excludeId ?? null],
  );
  return row?.count ?? 0;
}

function serializeUser(row: {
  id: string;
  email: string;
  name: string;
  role: Role;
  is_active: boolean;
  storage_quota_bytes: number | null;
  used_bytes: number;
  file_count: number;
  created_at: Date;
  last_login_at: Date | null;
}) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    isActive: row.is_active,
    storageQuotaBytes: row.storage_quota_bytes,
    usedBytes: row.used_bytes,
    fileCount: row.file_count,
    createdAt: row.created_at.toISOString(),
    lastLoginAt: row.last_login_at?.toISOString() ?? null,
    scopes: scopesForRole(row.role),
    hasPassword: true,
  };
}

const USER_SELECT = `
  SELECT u.id, u.email, u.name, u.role, u.is_active, u.storage_quota_bytes,
         u.created_at, u.last_login_at,
         coalesce(x.used_bytes, 0)::bigint AS used_bytes,
         coalesce(x.file_count, 0)::int AS file_count
  FROM users u
  LEFT JOIN (
    SELECT owner_id, sum(size) AS used_bytes, count(*) AS file_count
    FROM files GROUP BY owner_id
  ) x ON x.owner_id = u.id
`;

export async function userRoutes(app: FastifyInstance): Promise<void> {
  app.get('/users', { preHandler: guard({ roles: ['admin'], scope: 'admin' }) }, async () => {
    const rows = await many<Parameters<typeof serializeUser>[0]>(`${USER_SELECT} ORDER BY u.created_at ASC`);
    return { users: rows.map(serializeUser) };
  });

  app.post('/users', { preHandler: guard({ roles: ['admin'], scope: 'admin' }) }, async (request, reply) => {
    const body = parseBody(createUserSchema, request.body);
    const existing = await one('SELECT 1 FROM users WHERE email = $1', [body.email.toLowerCase()]);
    if (existing) throw conflict('This email address is already in use.');
    const hash = await hashPassword(body.password);
    const created = await one<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role, storage_quota_bytes)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [body.email.toLowerCase(), body.name, hash, body.role, body.storageQuotaBytes ?? null],
    );
    await audit(
      { id: request.auth!.user.id, label: request.auth!.user.email },
      'user.create',
      { targetType: 'user', targetId: created?.id, ip: request.ip, meta: { email: body.email, role: body.role } },
    );
    const row = await one<Parameters<typeof serializeUser>[0]>(`${USER_SELECT} WHERE u.id = $1`, [created?.id]);
    return reply.code(201).send({ user: row ? serializeUser(row) : null });
  });

  app.patch('/users/:id', { preHandler: guard({ roles: ['admin'], scope: 'admin' }) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseBody(updateUserSchema, request.body);
    const target = await one<{ id: string; role: Role; is_active: boolean; email: string; name: string }>(
      'SELECT id, role, is_active, email, name FROM users WHERE id = $1',
      [id],
    );
    if (!target) throw notFound('User not found.');

    const willLoseAdmin =
      target.role === 'admin' &&
      target.is_active &&
      ((body.role !== undefined && body.role !== 'admin') || body.isActive === false);
    if (willLoseAdmin && (await activeAdminCount(target.id)) === 0) {
      throw new AppError(400, 'last_admin', 'The last active administrator cannot be demoted or deactivated.');
    }
    if (target.id === request.auth!.user.id && body.isActive === false) {
      throw new AppError(400, 'self_deactivate', 'You cannot deactivate your own account.');
    }

    const fields: string[] = [];
    const values: unknown[] = [];
    const push = (column: string, value: unknown) => {
      values.push(value);
      fields.push(`${column} = $${values.length}`);
    };
    if (body.name !== undefined) push('name', body.name);
    if (body.role !== undefined) push('role', body.role);
    if (body.isActive !== undefined) push('is_active', body.isActive);
    if (body.storageQuotaBytes !== undefined) push('storage_quota_bytes', body.storageQuotaBytes);
    if (body.password !== undefined) push('password_hash', await hashPassword(body.password));
    if (fields.length === 0) throw new AppError(400, 'empty_update', 'No changes submitted.');

    values.push(id);
    await query(`UPDATE users SET ${fields.join(', ')}, updated_at = now() WHERE id = $${values.length}`, values);
    if (body.isActive === false || body.password !== undefined) {
      await query('DELETE FROM sessions WHERE user_id = $1', [id]);
    }
    await audit(
      { id: request.auth!.user.id, label: request.auth!.user.email },
      'user.update',
      { targetType: 'user', targetId: id, ip: request.ip, meta: { fields: Object.keys(body) } },
    );
    const row = await one<Parameters<typeof serializeUser>[0]>(`${USER_SELECT} WHERE u.id = $1`, [id]);
    return reply.send({ user: row ? serializeUser(row) : null });
  });

  app.delete('/users/:id', { preHandler: guard({ roles: ['admin'], scope: 'admin' }) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (id === request.auth!.user.id) throw new AppError(400, 'self_delete', 'You cannot delete your own account.');
    const target = await one<{ role: Role; email: string; is_active: boolean }>(
      'SELECT role, email, is_active FROM users WHERE id = $1',
      [id],
    );
    if (!target) throw notFound('User not found.');
    if (target.role === 'admin' && target.is_active && (await activeAdminCount(id)) === 0) {
      throw new AppError(400, 'last_admin', 'The last active administrator cannot be deleted.');
    }
    await query('DELETE FROM users WHERE id = $1', [id]);
    await audit(
      { id: request.auth!.user.id, label: request.auth!.user.email },
      'user.delete',
      { targetType: 'user', targetId: id, ip: request.ip, meta: { email: target.email } },
    );
    return reply.send({ ok: true, filesRetained: true });
  });

  app.get('/users/quota', { preHandler: guard() }, async (request) => {
    const settings = await getSettings();
    const used = await one<{ bytes: number; count: number }>(
      'SELECT coalesce(sum(size),0)::bigint AS bytes, count(*)::int AS count FROM files',
    );
    const own = await one<{ bytes: number }>(
      'SELECT coalesce(sum(size),0)::bigint AS bytes FROM files WHERE owner_id = $1',
      [request.auth!.user.id],
    );
    return {
      globalQuotaBytes: settings.storage.globalQuotaBytes,
      totalUsedBytes: used?.bytes ?? 0,
      fileCount: used?.count ?? 0,
      userUsedBytes: own?.bytes ?? 0,
    };
  });
}
