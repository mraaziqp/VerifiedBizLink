import { opsRoute, jsonBody } from '@/lib/ops/route';
import { decideJarvisRequest } from '@/lib/ops/jarvis-tools';
import { invalid } from '@/lib/ops/errors';

export const dynamic = 'force-dynamic';

/** POST { decision: approve|reject } — owner or manager only; approving runs it now. */
export const POST = opsRoute<{ id: string }>(async (req, ctx, { id }) => {
  const { decision } = await jsonBody(req);
  if (decision !== 'approve' && decision !== 'reject') throw invalid('decision must be approve or reject.');
  return { request: await decideJarvisRequest(ctx, id, decision) };
});
