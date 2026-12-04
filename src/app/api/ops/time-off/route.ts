import { opsRoute, jsonBody } from '@/lib/ops/route';
import { addTimeOff, listTimeOff } from '@/lib/ops/settings';
import { assertCan } from '@/lib/ops/access';

export const dynamic = 'force-dynamic';

export const GET = opsRoute(async (req, ctx) => {
  assertCan(ctx, 'read');
  const from = req.nextUrl.searchParams.get('from') ?? new Date().toISOString();
  const to = req.nextUrl.searchParams.get('to') ?? new Date(Date.now() + 90 * 86400000).toISOString();
  return { timeOff: await listTimeOff(ctx.businessId, new Date(from).toISOString(), new Date(to).toISOString()) };
});

export const POST = opsRoute(async (req, ctx) => addTimeOff(ctx, await jsonBody(req)), 201);
