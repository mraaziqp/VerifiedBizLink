import { z } from 'zod';
import { publicRoute, jsonBody } from '@/lib/ops/route';
import { customerContext, guardPublic, tellBusiness } from '@/lib/ops/public';
import { createBooking } from '@/lib/ops/bookings';
import { getSettings } from '@/lib/ops/settings';
import { formatLocal } from '@/lib/ops/time';
import { OpsError } from '@/lib/ops/errors';

export const dynamic = 'force-dynamic';

const bookSchema = z.object({
  serviceId: z.string().uuid(),
  startsAt: z.string().datetime({ offset: true }),
  staffUserId: z.string().uuid().optional().nullable(),
  name: z.string().trim().min(1).max(160),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().max(20).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
}).passthrough();

/** POST — a customer books an open slot. They get an email with a link to view or cancel it. */
export const POST = publicRoute<{ businessId: string }>(async (req, { businessId }) => {
  const body = await jsonBody(req);
  await guardPublic(req, `book:${businessId}`, body);
  const b = bookSchema.parse(body);
  const ctx = await customerContext(businessId, b.name);
  const settings = await getSettings(ctx.businessId);
  if (!settings.publicBookingEnabled) throw new OpsError(403, 'CLOSED', 'This business is not taking bookings online.');
  const result = await createBooking(ctx, {
    serviceId: b.serviceId, startsAt: b.startsAt, staffUserId: b.staffUserId ?? null,
    customerName: b.name, customerEmail: b.email, customerPhone: b.phone || null, notes: b.notes || null,
  });
  await tellBusiness(ctx.businessId, `New online booking: ${b.name}`, `${result.booking.serviceName}, ${formatLocal(result.booking.startsAt, settings.timezone)}`, 'ops.booking.new', result.booking.id);
  return {
    booking: { serviceName: result.booking.serviceName, startsAt: result.booking.startsAt, when: formatLocal(result.booking.startsAt, settings.timezone) },
    manageLink: result.manageLink,
    emailed: result.emailed,
  };
}, 201);
