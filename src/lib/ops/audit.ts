import db, { type Sql } from '@/lib/db';
import type { OpsContext } from './access';

/**
 * Records one change. Inside a transaction (pass tx) the record commits or
 * rolls back with the change it describes; outside one it never throws.
 */
export async function audit(
  ctx: OpsContext,
  action: string,
  entityType: string,
  entityId: string | null,
  detail: Record<string, unknown> | null = null,
  sql: Sql = db,
): Promise<void> {
  const write = sql`
    INSERT INTO ops_audit_log (business_id, actor_type, actor_user_id, actor_label, action, entity_type, entity_id, detail)
    VALUES (${ctx.businessId}, ${ctx.actor.type}, ${ctx.actor.userId}, ${ctx.actor.label}, ${action}, ${entityType}, ${entityId},
            ${detail ? JSON.stringify(detail) : null}::jsonb)
  `;
  if (sql !== db) {
    await write;
    return;
  }
  await write.catch((err) => console.error('[ops] audit write failed:', action, err?.message));
}

export async function listAudit(ctx: OpsContext, limit = 100) {
  const rows = await db`
    SELECT id, actor_type, actor_label, action, entity_type, entity_id, detail, created_at
    FROM ops_audit_log WHERE business_id = ${ctx.businessId}
    ORDER BY created_at DESC, id DESC LIMIT ${Math.min(Math.max(limit, 1), 500)}
  `;
  return rows.map((r) => ({
    id: Number(r.id), actorType: r.actor_type, actor: r.actor_label, action: r.action,
    entityType: r.entity_type, entityId: r.entity_id, detail: r.detail ?? null, at: new Date(r.created_at).toISOString(),
  }));
}
