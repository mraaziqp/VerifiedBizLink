import { opsRoute, jsonBody, queryOf } from '@/lib/ops/route';
import { createLead, searchLeads } from '@/lib/ops/leads';
import { idempotent, idempotencyKeyFrom } from '@/lib/ops/idempotency';

export const dynamic = 'force-dynamic';

/** GET /api/ops/leads?query=&status=&assignedUserId=&followupDue=true&limit= */
export const GET = opsRoute(async (req, ctx) => ({ leads: await searchLeads(ctx, queryOf(req, ['limit'], ['followupDue'])) }));

/** POST /api/ops/leads — send an Idempotency-Key header to make retries safe. */
export const POST = opsRoute(async (req, ctx) => {
  const body = await jsonBody(req);
  const { result, replayed } = await idempotent(ctx, idempotencyKeyFrom(req.headers), 'lead.create', () => createLead(ctx, body));
  return { lead: result, replayed };
}, 201);
