import db from '@/lib/db';
import type { OpsContext } from './access';
import { OpsError, invalid } from './errors';

/**
 * Runs `work` at most once per (business, key). A retry with the same key gets
 * the first result back (replayed: true) instead of creating a second lead,
 * quote or booking, or sending a second email.
 *
 * The key is claimed before the work starts (a 'pending' row), so two copies
 * of the same request arriving together cannot both run: the second is told
 * the first is still in progress. If the work fails the claim is released and
 * the same key may be retried.
 */
export async function idempotent<T>(
  ctx: OpsContext,
  key: string | null | undefined,
  operation: string,
  work: () => Promise<T>,
): Promise<{ result: T; replayed: boolean }> {
  if (!key) return { result: await work(), replayed: false };
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) throw invalid('Idempotency key must be 8-128 letters, digits or . _ : -');

  const claimed = await db`
    INSERT INTO ops_idempotency (business_id, key, operation, response)
    VALUES (${ctx.businessId}, ${key}, ${operation}, '{"pending":true}'::jsonb)
    ON CONFLICT (business_id, key) DO NOTHING
    RETURNING key
  `;
  if (!claimed.length) {
    const [prior] = await db`SELECT operation, response FROM ops_idempotency WHERE business_id = ${ctx.businessId} AND key = ${key}`;
    if (prior && prior.operation !== operation) {
      throw new OpsError(422, 'IDEMPOTENCY_KEY_REUSED', 'That idempotency key was already used for a different operation.');
    }
    if (!prior || prior.response?.pending) {
      throw new OpsError(409, 'IN_PROGRESS', 'The same request is still being processed. Try again in a moment.');
    }
    return { result: prior.response.value as T, replayed: true };
  }

  try {
    const result = await work();
    await db`
      UPDATE ops_idempotency SET response = ${JSON.stringify({ value: result ?? null })}::jsonb
      WHERE business_id = ${ctx.businessId} AND key = ${key}
    `;
    return { result, replayed: false };
  } catch (err) {
    await db`DELETE FROM ops_idempotency WHERE business_id = ${ctx.businessId} AND key = ${key}`.catch(() => {});
    throw err;
  }
}

/** The key a client sent: the Idempotency-Key header. */
export function idempotencyKeyFrom(headers: Headers): string | null {
  return headers.get('idempotency-key')?.trim() || null;
}
