import { opsRoute } from '@/lib/ops/route';
import { removeTimeOff } from '@/lib/ops/settings';

export const dynamic = 'force-dynamic';

export const DELETE = opsRoute<{ id: string }>(async (_req, ctx, { id }) => removeTimeOff(ctx, id));
