import { opsRoute } from '@/lib/ops/route';
import { listJarvisRequests } from '@/lib/ops/jarvis-tools';
import { assertCan, can } from '@/lib/ops/access';

export const dynamic = 'force-dynamic';

/** GET /api/ops/jarvis-requests?status=pending — what Jarvis has asked to do here. */
export const GET = opsRoute(async (req, ctx) => {
  assertCan(ctx, 'read');
  return { requests: await listJarvisRequests(ctx, req.nextUrl.searchParams.get('status') ?? undefined), canApprove: can(ctx, 'jarvis.approve') };
});
