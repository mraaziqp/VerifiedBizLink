import { opsRoute, jsonBody } from '@/lib/ops/route';
import { getHours, getSettings, listServices, listStaff, updateSettings } from '@/lib/ops/settings';
import { assertCan, can } from '@/lib/ops/access';

export const dynamic = 'force-dynamic';

/** GET /api/ops/settings — settings, services (all), the business's hours, staff and each one's own hours. */
export const GET = opsRoute(async (_req, ctx) => {
  assertCan(ctx, 'read');
  const staff = await listStaff(ctx.businessId);
  return {
    settings: await getSettings(ctx.businessId),
    services: await listServices(ctx.businessId, { includeInactive: true }),
    hours: await getHours(ctx.businessId, null),
    staff: await Promise.all(staff.map(async (s) => ({ ...s, hours: await getHours(ctx.businessId, s.userId) }))),
    role: ctx.role,
    canManage: can(ctx, 'settings.write'),
    canConfigureJarvis: can(ctx, 'jarvis.configure'),
  };
});

/** PATCH /api/ops/settings — owner/manager; jarvisLevel is owner-only. */
export const PATCH = opsRoute(async (req, ctx) => ({ settings: await updateSettings(ctx, await jsonBody(req)) }));
