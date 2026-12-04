import { opsRoute, jsonBody } from '@/lib/ops/route';
import { cancelBooking, closeBooking, getBooking, rescheduleBooking } from '@/lib/ops/bookings';
import { invalid } from '@/lib/ops/errors';

export const dynamic = 'force-dynamic';

export const GET = opsRoute<{ id: string }>(async (_req, ctx, { id }) => ({ booking: await getBooking(ctx, id) }));

/** PATCH { action: reschedule|cancel|complete|no_show, ... } */
export const PATCH = opsRoute<{ id: string }>(async (req, ctx, { id }) => {
  const { action, ...rest } = await jsonBody(req);
  if (action === 'reschedule') return rescheduleBooking(ctx, id, rest);
  if (action === 'cancel') return cancelBooking(ctx, id, rest);
  if (action === 'complete' || action === 'no_show') return { booking: await closeBooking(ctx, id, action === 'complete' ? 'completed' : 'no_show') };
  throw invalid('action must be reschedule, cancel, complete or no_show.');
});
