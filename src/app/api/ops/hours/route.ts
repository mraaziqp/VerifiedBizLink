import { opsRoute, jsonBody } from '@/lib/ops/route';
import { getHours, setHours } from '@/lib/ops/settings';
import { assertCan, isUuid } from '@/lib/ops/access';
import { invalid } from '@/lib/ops/errors';

export const dynamic = 'force-dynamic';

/** GET /api/ops/hours?userId= — the business's hours, or one staff member's own. */
export const GET = opsRoute(async (req, ctx) => {
  assertCan(ctx, 'read');
  const userId = req.nextUrl.searchParams.get('userId');
  return { hours: await getHours(ctx.businessId, isUuid(userId) ? userId : null) };
});

/** PUT /api/ops/hours { userId?, blocks: [{ weekday, startMinute, endMinute }] } — replaces them. */
export const PUT = opsRoute(async (req, ctx) => {
  const body = await jsonBody(req);
  if (body.userId != null && !isUuid(body.userId)) throw invalid('userId must be a staff member id.');
  return { hours: await setHours(ctx, (body.userId as string) ?? null, body.blocks) };
});
