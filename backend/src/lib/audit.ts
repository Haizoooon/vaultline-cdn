import { query } from '../db/pool.js';

export interface AuditActor {
  id?: string | null;
  label: string;
}

export async function audit(
  actor: AuditActor,
  action: string,
  options: {
    targetType?: string;
    targetId?: string;
    meta?: Record<string, unknown>;
    ip?: string | null;
  } = {},
): Promise<void> {
  try {
    await query(
      `INSERT INTO audit_logs (user_id, actor_label, action, target_type, target_id, meta, ip)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
      [
        actor.id ?? null,
        actor.label,
        action,
        options.targetType ?? null,
        options.targetId ?? null,
        JSON.stringify(options.meta ?? {}),
        options.ip ?? null,
      ],
    );
  } catch (error) {
    // Audit logging must never break the request itself.
    console.error('[audit] failed to write entry', { action, error });
  }
}
