import { publicRoute, jsonBody } from '@/lib/ops/route';
import { cancelByToken, viewBookingByToken } from '@/lib/ops/bookings';
import { guardPublic, tellBusiness } from '@/lib/ops/public';
import { OpsError } from '@/lib/ops/errors';
import db from '@/lib/db';

export const dynamic = 'force-dynamic';

export const GET = publicRoute<{ token: string }>(async (req, { token }) => {
  await guardPublic(req, 'booking-view', undefined, 60, 900);
  const view = await viewBookingByToken(token);
  if (!view) throw new OpsError(404, 'NOT_FOUND', 'This booking link is not valid any more.');
  return view;
});

/** POST { reason? } — the customer cancels. */
export const POST = publicRoute<{ token: string }>(async (req, { token }) => {
  const body = await jsonBody(req);
  await guardPublic(req, 'booking-cancel', body, 10, 900);
  const booking = await cancelByToken(token, { reason: body.reason });
  const [row] = await db`SELECT business_id FROM ops_bookings WHERE id = ${booking.id}`;
  if (row) await tellBusiness(String(row.business_id), `Booking cancelled by ${booking.customerName}`, `${booking.serviceName}${booking.cancelReason ? ` — ${booking.cancelReason}` : ''}`, 'ops.booking.cancelled', booking.id);
  return { status: booking.status };
});
