import { opsRoute, jsonBody } from '@/lib/ops/route';
import { scheduleFollowup } from '@/lib/ops/leads';

export const dynamic = 'force-dynamic';

export const POST = opsRoute<{ id: string }>(async (req, ctx, { id }) => ({ followup: await scheduleFollowup(ctx, id, await jsonBody(req)) }), 201);
