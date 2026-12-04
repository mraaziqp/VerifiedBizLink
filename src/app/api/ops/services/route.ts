import { opsRoute, jsonBody } from '@/lib/ops/route';
import { createService, listServices } from '@/lib/ops/settings';
import { assertCan } from '@/lib/ops/access';

export const dynamic = 'force-dynamic';

export const GET = opsRoute(async (req, ctx) => {
  assertCan(ctx, 'read');
  return { services: await listServices(ctx.businessId, { includeInactive: req.nextUrl.searchParams.get('all') === 'true' }) };
});

export const POST = opsRoute(async (req, ctx) => ({ service: await createService(ctx, await jsonBody(req)) }), 201);
