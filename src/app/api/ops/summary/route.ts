import { opsRoute } from '@/lib/ops/route';
import { businessSummary } from '@/lib/ops/summary';
import { dueFollowups } from '@/lib/ops/leads';
import { can } from '@/lib/ops/access';

export const dynamic = 'force-dynamic';

/** GET /api/ops/summary — the dashboard: pipeline, follow-ups due, quotes, today's bookings. */
export const GET = opsRoute(async (_req, ctx) => ({
  ...(await businessSummary(ctx)),
  followupsDue: await dueFollowups(ctx),
  role: ctx.role,
  canWrite: can(ctx, 'leads.write'),
  canManage: can(ctx, 'settings.write'),
  businessId: ctx.businessId,
}));
