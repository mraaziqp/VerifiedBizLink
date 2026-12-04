import { opsRoute } from '@/lib/ops/route';
import { dueFollowups } from '@/lib/ops/leads';

export const dynamic = 'force-dynamic';

/** GET /api/ops/followups?by=<ISO> — open follow-ups due by then (default now). */
export const GET = opsRoute(async (req, ctx) => {
  const by = req.nextUrl.searchParams.get('by');
  return { followups: await dueFollowups(ctx, by && !Number.isNaN(Date.parse(by)) ? new Date(by).toISOString() : undefined) };
});
