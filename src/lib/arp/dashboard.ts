/**
 * ARP Cloud Solutions — Consolidated Ecosystem Telemetry & Dashboard Engine
 * 
 * Aggregates live business KPIs across Leads, Quotes, Bookings, and Origin Apps.
 */

import db from '@/lib/db';
import { ensureLeadsTable } from './leads-adapter';
import { ensureQuotesTable } from './quotes-adapter';
import { ensureBookingsTable } from './bookings-adapter';
import type { EcosystemDashboardOverview } from './types';

export async function getEcosystemDashboardOverview(
  businessId: string
): Promise<EcosystemDashboardOverview> {
  await Promise.all([
    ensureLeadsTable(),
    ensureQuotesTable(),
    ensureBookingsTable(),
  ]);

  // 1. Leads Telemetry
  const leadRows = await db`
    SELECT status, origin_app_id, COUNT(*)::int as count
    FROM arp_leads
    WHERE business_id = ${businessId}
    GROUP BY status, origin_app_id
  `;

  // 2. Quotes Telemetry
  const quoteRows = await db`
    SELECT status, origin_app_id, COUNT(*)::int as count, COALESCE(SUM(total_cents), 0)::bigint as total_value
    FROM arp_quotes
    WHERE business_id = ${businessId}
    GROUP BY status, origin_app_id
  `;

  // 3. Bookings Telemetry
  const bookingRows = await db`
    SELECT status, origin_app_id, COUNT(*)::int as count
    FROM arp_bookings
    WHERE business_id = ${businessId}
    GROUP BY status, origin_app_id
  `;

  let totalLeads = 0;
  let newLeads = 0;
  let leadsAwaitingFollowUp = 0;

  const byApp: Record<string, { leads: number; quotes: number; bookings: number }> = {};

  const ensureApp = (app: string) => {
    if (!byApp[app]) byApp[app] = { leads: 0, quotes: 0, bookings: 0 };
  };

  for (const r of leadRows) {
    const c = Number(r.count || 0);
    totalLeads += c;
    if (r.status === 'new') newLeads += c;
    if (r.status === 'contacted' || r.status === 'quoted') leadsAwaitingFollowUp += c;
    const app = String(r.origin_app_id || 'unknown');
    ensureApp(app);
    byApp[app].leads += c;
  }

  let quotesAwaitingAcceptance = 0;
  let acceptedQuotes = 0;
  let totalQuotedValueCents = 0;

  for (const r of quoteRows) {
    const c = Number(r.count || 0);
    const val = Number(r.total_value || 0);
    totalQuotedValueCents += val;
    if (r.status === 'sent' || r.status === 'pending' || r.status === 'draft') quotesAwaitingAcceptance += c;
    if (r.status === 'accepted') acceptedQuotes += c;
    const app = String(r.origin_app_id || 'unknown');
    ensureApp(app);
    byApp[app].quotes += c;
  }

  let upcomingBookings = 0;
  let pendingHandoverCount = 0;
  let completedBookings = 0;

  for (const r of bookingRows) {
    const c = Number(r.count || 0);
    if (r.status === 'confirmed' || r.status === 'active') upcomingBookings += c;
    if (r.status === 'pending_handover') pendingHandoverCount += c;
    if (r.status === 'completed') completedBookings += c;
    const app = String(r.origin_app_id || 'unknown');
    ensureApp(app);
    byApp[app].bookings += c;
  }

  return {
    totalLeads,
    newLeads,
    leadsAwaitingFollowUp,
    quotesAwaitingAcceptance,
    acceptedQuotes,
    totalQuotedValueCents,
    upcomingBookings,
    pendingHandoverCount,
    completedBookings,
    byApp,
  };
}
