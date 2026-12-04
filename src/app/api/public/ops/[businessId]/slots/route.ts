import { publicRoute, queryOf } from '@/lib/ops/route';
import { customerContext, guardPublic } from '@/lib/ops/public';
import { availableSlots } from '@/lib/ops/bookings';
import { getSettings } from '@/lib/ops/settings';
import { OpsError } from '@/lib/ops/errors';

export const dynamic = 'force-dynamic';

/** GET ?serviceId=&from=YYYY-MM-DD&days=&staffUserId= — open times for online booking. */
export const GET = publicRoute<{ businessId: string }>(async (req, { businessId }) => {
  await guardPublic(req, `slots:${businessId}`, undefined, 120, 900);
  const ctx = await customerContext(businessId, 'Visitor');
  if (!(await getSettings(ctx.businessId)).publicBookingEnabled) throw new OpsError(403, 'CLOSED', 'This business is not taking bookings online.');
  const q = queryOf(req, ['days']);
  if (!q.serviceId) throw new OpsError(400, 'INVALID', 'Choose a service.');
  return availableSlots(ctx, { serviceId: q.serviceId, from: q.from, days: q.days ?? 7, ...(q.staffUserId ? { staffUserId: q.staffUserId } : {}) });
});
