import { opsRoute, jsonBody } from '@/lib/ops/route';
import { getLead, updateLead } from '@/lib/ops/leads';

export const dynamic = 'force-dynamic';

export const GET = opsRoute<{ id: string }>(async (_req, ctx, { id }) => ({ lead: await getLead(ctx, id) }));

/** PATCH — details, assignment, or a pipeline move { status, lostReason? }. */
export const PATCH = opsRoute<{ id: string }>(async (req, ctx, { id }) => ({ lead: await updateLead(ctx, id, await jsonBody(req)) }));
