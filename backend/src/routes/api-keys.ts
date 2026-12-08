import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { many, one, query } from '../db/pool.js';
import { guard } from '../lib/auth.js';
import { generateApiKey } from '../lib/tokens.js';
import { ALL_SCOPES, normalizeScopes, type Role, type Scope } from '../lib/scopes.js';
import { parseBody } from '../lib/validate.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';

const createKeySchema = z.object({
  name: z.string().trim().min(1, 'Name is required.').max(80),
  scopes: z.array(z.enum(ALL_SCOPES)).min(1).max(ALL_SCOPES.length),
  expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
  rateLimitPerMin: z.number().int().min(10).max(100000).nullable().optional(),
});

interface KeyRow {
  id: string;
  name: string;
  prefix: string;
  scopes: Scope[];
  rate_limit_per_min: number | null;
  created_at: Date;
  last_used_at: Date | null;
  expires_at: Date | null;
  revoked_at: Date | null;
  user_id: string;
  user_name: string;
  user_email: string;
}

function serializeKey(row: KeyRow) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    maskedKey: `cdn_${row.prefix}••••••••`,
    scopes: row.scopes,
    rateLimitPerMin: row.rate_limit_per_min,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    expiresAt: row.expires_at?.toISOString() ?? null,
    revokedAt: row.revoked_at?.toISOString() ?? null,
    userId: row.user_id,
    userName: row.user_name,
    userEmail: row.user_email,
  };
}

export async function apiKeyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api-keys', { preHandler: guard({ sessionOnly: true }) }, async (request) => {
    const auth = request.auth!;
    const isAdmin = auth.user.role === 'admin';
    const all = (request.query as { all?: string }).all === 'true' && isAdmin;
    const rows = await many<KeyRow>(
      `SELECT k.id, k.name, k.prefix, k.scopes, k.rate_limit_per_min, k.created_at,
              k.last_used_at, k.expires_at, k.revoked_at,
              u.id AS user_id, u.name AS user_name, u.email AS user_email
       FROM api_keys k JOIN users u ON u.id = k.user_id
       WHERE ($1::boolean = true OR k.user_id = $2)
       ORDER BY k.created_at DESC`,
      [all, auth.user.id],
    );
    return { keys: rows.map(serializeKey) };
  });

  app.post('/api-keys', { preHandler: guard({ sessionOnly: true, scope: 'files:read' }) }, async (request, reply) => {
    const auth = request.auth!;
    const body = parseBody(createKeySchema, request.body);
    let scopes: Scope[];
    try {
      scopes = normalizeScopes(auth.user.role, body.scopes);
    } catch (error) {
      throw new AppError(400, 'invalid_scopes', (error as Error).message);
    }
    const generated = generateApiKey();
    const expiresAt = body.expiresInDays
      ? new Date(Date.now() + body.expiresInDays * 24 * 3600 * 1000)
      : null;
    const created = await one<{ id: string }>(
      `INSERT INTO api_keys (user_id, name, prefix, key_hash, scopes, rate_limit_per_min, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [auth.user.id, body.name, generated.prefix, generated.hash, scopes, body.rateLimitPerMin ?? null, expiresAt],
    );
    await audit(
      { id: auth.user.id, label: auth.user.email },
      'api_key.create',
      { targetType: 'api_key', targetId: created?.id, ip: request.ip, meta: { name: body.name, scopes } },
    );
    return reply.code(201).send({
      key: generated.plain,
      apiKey: {
        id: created?.id,
        name: body.name,
        prefix: generated.prefix,
        maskedKey: `cdn_${generated.prefix}••••••••`,
        scopes,
        rateLimitPerMin: body.rateLimitPerMin ?? null,
        expiresAt: expiresAt?.toISOString() ?? null,
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        revokedAt: null,
        userId: auth.user.id,
        userName: auth.user.name,
        userEmail: auth.user.email,
      },
    });
  });

  app.patch('/api-keys/:id', { preHandler: guard({ sessionOnly: true }) }, async (request, reply) => {
    const auth = request.auth!;
    const { id } = request.params as { id: string };
    const body = parseBody(
      z.object({
        name: z.string().trim().min(1).max(80).optional(),
        rateLimitPerMin: z.number().int().min(10).max(100000).nullable().optional(),
      }),
      request.body,
    );
    const key = await one<{ user_id: string }>('SELECT user_id FROM api_keys WHERE id = $1', [id]);
    if (!key) throw notFound('API key not found.');
    if (key.user_id !== auth.user.id && auth.user.role !== 'admin') throw notFound('API key not found.');
    const fields: string[] = [];
    const values: unknown[] = [];
    if (body.name !== undefined) {
      values.push(body.name);
      fields.push(`name = $${values.length}`);
    }
    if (body.rateLimitPerMin !== undefined) {
      values.push(body.rateLimitPerMin);
      fields.push(`rate_limit_per_min = $${values.length}`);
    }
    if (fields.length === 0) throw new AppError(400, 'empty_update', 'No changes submitted.');
    values.push(id);
    await query(`UPDATE api_keys SET ${fields.join(', ')} WHERE id = $${values.length}`, values);
    await audit(
      { id: auth.user.id, label: auth.user.email },
      'api_key.update',
      { targetType: 'api_key', targetId: id, ip: request.ip, meta: { fields: Object.keys(body) } },
    );
    return reply.send({ ok: true });
  });

  app.delete('/api-keys/:id', { preHandler: guard({ sessionOnly: true }) }, async (request, reply) => {
    const auth = request.auth!;
    const { id } = request.params as { id: string };
    const key = await one<{ user_id: string; name: string }>('SELECT user_id, name FROM api_keys WHERE id = $1', [id]);
    if (!key) throw notFound('API key not found.');
    if (key.user_id !== auth.user.id && auth.user.role !== 'admin') throw notFound('API key not found.');
    await query('UPDATE api_keys SET revoked_at = now() WHERE id = $1', [id]);
    await audit(
      { id: auth.user.id, label: auth.user.email },
      'api_key.revoke',
      { targetType: 'api_key', targetId: id, ip: request.ip, meta: { name: key.name } },
    );
    return reply.send({ ok: true });
  });
}
