import db, { withTransaction } from '@/lib/db';
import { OPS_MIGRATIONS, LATEST_OPS_SCHEMA_VERSION } from './migrations';

let schemaReady: Promise<void> | null = null;

/**
 * Brings the Business Operations schema up to date, once per server instance,
 * the same way the POS does: each pending migration in one transaction, under
 * an advisory lock so concurrent cold starts cannot race. A failed migration
 * rolls back and every operations request reports it until it is fixed.
 */
export function ensureOpsSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = runPendingOpsMigrations()
      .then(() => undefined)
      .catch((err) => {
        schemaReady = null;
        console.error('[ops] schema migration failed:', err);
        throw new Error(`Business operations database is not ready: ${err instanceof Error ? err.message : String(err)}`);
      });
  }
  return schemaReady;
}

export async function runPendingOpsMigrations(): Promise<number[]> {
  await db`
    CREATE TABLE IF NOT EXISTS ops_schema_migrations (
      version     INTEGER PRIMARY KEY,
      name        TEXT NOT NULL,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  const [current] = await db`SELECT COALESCE(MAX(version), 0)::int AS v FROM ops_schema_migrations`;
  if (Number(current?.v ?? 0) >= LATEST_OPS_SCHEMA_VERSION) return [];

  const applied: number[] = [];
  for (const migration of OPS_MIGRATIONS) {
    const didApply = await withTransaction(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('verifiedbizlink_ops_schema'))`;
      const [done] = await tx`SELECT 1 FROM ops_schema_migrations WHERE version = ${migration.version}`;
      if (done) return false;
      await tx([migration.sql] as unknown as TemplateStringsArray);
      await tx`INSERT INTO ops_schema_migrations (version, name) VALUES (${migration.version}, ${migration.name})`;
      return true;
    });
    if (didApply) applied.push(migration.version);
  }
  return applied;
}

export function __resetOpsSchemaCacheForTests() {
  schemaReady = null;
}
