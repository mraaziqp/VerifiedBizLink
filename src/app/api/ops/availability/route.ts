import { opsRoute, queryOf } from '@/lib/ops/route';
import { availableSlots } from '@/lib/ops/bookings';

export const dynamic = 'force-dynamic';

/** GET /api/ops/availability?serviceId=|durationMinutes=&from=YYYY-MM-DD&days=&staffUserId= */
export const GET = opsRoute(async (req, ctx) => availableSlots(ctx, queryOf(req, ['days', 'durationMinutes'])));
