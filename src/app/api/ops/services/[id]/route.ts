import { opsRoute, jsonBody } from '@/lib/ops/route';
import { updateService } from '@/lib/ops/settings';

export const dynamic = 'force-dynamic';

export const PATCH = opsRoute<{ id: string }>(async (req, ctx, { id }) => ({ service: await updateService(ctx, id, await jsonBody(req)) }));
