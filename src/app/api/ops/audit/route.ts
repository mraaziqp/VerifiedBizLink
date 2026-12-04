import { opsRoute } from '@/lib/ops/route';
import { listAudit } from '@/lib/ops/audit';
import { assertCan } from '@/lib/ops/access';

export const dynamic = 'force-dynamic';

export const GET = opsRoute(async (req, ctx) => {
  assertCan(ctx, 'settings.write');
  return { entries: await listAudit(ctx, Number(req.nextUrl.searchParams.get('limit') ?? 100)) };
});
