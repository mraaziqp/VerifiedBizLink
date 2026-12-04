import { opsRoute, jsonBody, queryOf } from '@/lib/ops/route';
import { createBooking, listBookings } from '@/lib/ops/bookings';
import { idempotent, idempotencyKeyFrom } from '@/lib/ops/idempotency';

export const dynamic = 'force-dynamic';

/** GET /api/ops/bookings?from=&to=&status=&staffUserId=&customer= */
export const GET = opsRoute(async (req, ctx) => ({ bookings: await listBookings(ctx, queryOf(req, ['limit'])) }));

export const POST = opsRoute(async (req, ctx) => {
  const body = await jsonBody(req);
  const { result, replayed } = await idempotent(ctx, idempotencyKeyFrom(req.headers), 'booking.create', () => createBooking(ctx, body));
  return { ...result, replayed };
}, 201);
