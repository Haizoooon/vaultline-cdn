import type { FastifyInstance } from 'fastify';
import { many, one } from '../db/pool.js';
import { guard } from '../lib/auth.js';

export async function auditRoutes(app: FastifyInstance): Promise<void> {
  app.get('/audit', { preHandler: guard({ sessionOnly: true }) }, async (request) => {
    const auth = request.auth!;
    const query = request.query as { limit?: string; offset?: string; action?: string };
    const limit = Math.min(200, Math.max(1, Number.parseInt(query.limit ?? '50', 10) || 50));
    const offset = Math.max(0, Number.parseInt(query.offset ?? '0', 10) || 0);
    const isAdmin = auth.user.role === 'admin';
    const action = query.action?.trim();
    const rows = await many<{
      id: number;
      actor_label: string;
      action: string;
      target_type: string | null;
      target_id: string | null;
      meta: Record<string, unknown>;
      ip: string | null;
      created_at: Date;
      user_id: string | null;
    }>(
      `SELECT id, actor_label, action, target_type, target_id, meta, ip, created_at, user_id
       FROM audit_logs
       WHERE ($1::boolean = true OR user_id = $2)
         AND ($3::text IS NULL OR action LIKE $3 || '%')
       ORDER BY created_at DESC
       LIMIT $4 OFFSET $5`,
      [isAdmin, auth.user.id, action ?? null, limit, offset],
    );
    const total = await one<{ count: number }>(
      `SELECT count(*)::int AS count FROM audit_logs
       WHERE ($1::boolean = true OR user_id = $2) AND ($3::text IS NULL OR action LIKE $3 || '%')`,
      [isAdmin, auth.user.id, action ?? null],
    );
    return {
      entries: rows.map((row) => ({
        id: row.id,
        actor: row.actor_label,
        action: row.action,
        targetType: row.target_type,
        targetId: row.target_id,
        meta: row.meta,
        ip: row.ip,
        createdAt: row.created_at.toISOString(),
      })),
      total: total?.count ?? 0,
      limit,
      offset,
    };
  });
}
