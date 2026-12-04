import { opsRoute, jsonBody } from '@/lib/ops/route';
import { completeFollowup } from '@/lib/ops/leads';

export const dynamic = 'force-dynamic';

/** POST /api/ops/followups/:id { outcome? } — mark it done. */
export const POST = opsRoute<{ id: string }>(async (req, ctx, { id }) => completeFollowup(ctx, id, await jsonBody(req)));
