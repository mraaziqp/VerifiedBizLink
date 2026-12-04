import { opsRoute, jsonBody } from '@/lib/ops/route';
import { recordDecision } from '@/lib/ops/quotes';

export const dynamic = 'force-dynamic';

/** POST { decision: accepted|declined, note? } — the customer told the business. */
export const POST = opsRoute<{ id: string }>(async (req, ctx, { id }) => ({ quote: await recordDecision(ctx, id, await jsonBody(req)) }));
