import db from '@/lib/db';
import { assertCan, type OpsContext } from './access';
import { getSettings } from './settings';
import { addDays, localDate, zonedTimeToUtc } from './time';

const n = (v: unknown) => Number(v ?? 0) || 0;

/** The day at a glance: pipeline, follow-ups due, open quotes, today's and this week's bookings. */
export async function businessSummary(ctx: OpsContext) {
  assertCan(ctx, 'read');
  const settings = await getSettings(ctx.businessId);
  const today = localDate(new Date(), settings.timezone);
  const dayStart = zonedTimeToUtc(today, 0, settings.timezone).toISOString();
  const dayEnd = zonedTimeToUtc(addDays(today, 1), 0, settings.timezone).toISOString();
  const weekEnd = zonedTimeToUtc(addDays(today, 7), 0, settings.timezone).toISOString();

  const [leads, followups, quotes, bookings, todays, requests] = await Promise.all([
    db`SELECT status, COUNT(*)::int AS c, COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days')::int AS week
       FROM ops_leads WHERE business_id = ${ctx.businessId} GROUP BY status`,
    db`SELECT COUNT(*)::int AS due FROM ops_followups WHERE business_id = ${ctx.businessId} AND done_at IS NULL AND due_at <= NOW()`,
    db`SELECT
         COUNT(*) FILTER (WHERE status IN ('sent', 'viewed'))::int AS open,
         COALESCE(SUM(total_cents) FILTER (WHERE status IN ('sent', 'viewed')), 0) AS open_value,
         COUNT(*) FILTER (WHERE status = 'draft')::int AS drafts,
         COUNT(*) FILTER (WHERE status = 'accepted' AND decided_at > NOW() - INTERVAL '30 days')::int AS won_30d,
         COALESCE(SUM(total_cents) FILTER (WHERE status = 'accepted' AND decided_at > NOW() - INTERVAL '30 days'), 0) AS won_value_30d,
         COUNT(*) FILTER (WHERE status = 'declined' AND decided_at > NOW() - INTERVAL '30 days')::int AS lost_30d,
         COUNT(*) FILTER (WHERE status IN ('sent', 'viewed') AND valid_until <= (NOW() AT TIME ZONE ${settings.timezone})::date + 3)::int AS expiring_soon
       FROM ops_quotes WHERE business_id = ${ctx.businessId}`,
    db`SELECT COUNT(*) FILTER (WHERE starts_at >= ${dayStart} AND starts_at < ${dayEnd})::int AS today,
              COUNT(*) FILTER (WHERE starts_at >= ${dayStart} AND starts_at < ${weekEnd})::int AS week
       FROM ops_bookings WHERE business_id = ${ctx.businessId} AND status = 'confirmed'`,
    db`SELECT id, service_name, customer_name, starts_at, staff_user_id FROM ops_bookings
       WHERE business_id = ${ctx.businessId} AND status = 'confirmed' AND starts_at >= ${dayStart} AND starts_at < ${dayEnd} ORDER BY starts_at`,
    db`SELECT COUNT(*)::int AS c FROM ops_jarvis_requests WHERE business_id = ${ctx.businessId} AND status = 'pending' AND expires_at > NOW()`,
  ]);

  const byStatus = Object.fromEntries(['new', 'contacted', 'quoted', 'won', 'lost'].map((s) => [s, n(leads.find((l) => l.status === s)?.c)]));
  const q = quotes[0] ?? {};
  const decided = n(q.won_30d) + n(q.lost_30d);
  return {
    business: ctx.businessName,
    timezone: settings.timezone,
    date: today,
    leads: { byStatus, open: byStatus.new + byStatus.contacted + byStatus.quoted, newThisWeek: leads.reduce((a, l) => a + n(l.week), 0), followupsDue: n(followups[0]?.due) },
    quotes: {
      open: n(q.open), openValueCents: n(q.open_value), drafts: n(q.drafts), expiringWithin3Days: n(q.expiring_soon),
      acceptedLast30Days: n(q.won_30d), acceptedValueLast30DaysCents: n(q.won_value_30d),
      acceptanceRateLast30Days: decided ? Math.round((n(q.won_30d) / decided) * 100) : null,
    },
    bookings: {
      today: n(bookings[0]?.today), next7Days: n(bookings[0]?.week),
      todaysSchedule: todays.map((b) => ({ id: String(b.id), service: b.service_name, customer: b.customer_name, startsAt: new Date(b.starts_at).toISOString(), staffUserId: b.staff_user_id ?? null })),
    },
    jarvis: { level: settings.jarvisLevel, pendingApprovals: n(requests[0]?.c) },
  };
}
