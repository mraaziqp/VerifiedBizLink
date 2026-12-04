import type { NextRequest } from 'next/server';
import db from '@/lib/db';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { inspectRequestForBots } from '@/lib/bot-protection';
import { notifyJarvis } from '@/lib/jarvis';
import { contextForBusiness, type OpsContext } from './access';
import { OpsError } from './errors';
import { getSettings, listServices, listStaff } from './settings';

/**
 * Shared by the customer-facing routes (enquiry form, online booking, the
 * quote and booking links): rate limits, bot checks and the business's own
 * on/off switches, so a public page can never do more than the owner allowed.
 */

export async function guardPublic(req: NextRequest, bucket: string, body: Record<string, unknown> | undefined, limit = 5, windowSecs = 900) {
  const bot = inspectRequestForBots(req, body);
  if (bot.isBot) throw new OpsError(400, 'BLOCKED', 'This request looks automated and was blocked.');
  const rl = await rateLimit(`ops:${bucket}:${clientIp(req.headers)}`, limit, windowSecs);
  if (!rl.allowed) throw new OpsError(429, 'RATE_LIMITED', `Too many requests. Try again in ${rl.retryAfterSecs} seconds.`);
}

export async function customerContext(businessId: string, label: string): Promise<OpsContext> {
  return contextForBusiness(businessId, 'customer', { type: 'customer', userId: null, label: `${label} (online)` });
}

/** What the public booking / enquiry page shows. No staff emails, no prices of hidden services. */
export async function publicBusinessProfile(businessId: string) {
  const ctx = await customerContext(businessId, 'Visitor');
  const settings = await getSettings(ctx.businessId);
  const [biz] = await db`SELECT COALESCE(company_name, name) AS name, logo_url, phone, address, website FROM businesses WHERE id = ${ctx.businessId}`;
  const services = settings.publicBookingEnabled ? (await listServices(ctx.businessId)).filter((s) => s.bookableOnline) : [];
  const withHours = await db`SELECT DISTINCT user_id FROM ops_working_hours WHERE business_id = ${ctx.businessId} AND user_id IS NOT NULL`;
  const bookable = new Set(withHours.map((r) => String(r.user_id)));
  // Public: a first name only, and never anything derived from an email address.
  const staff = (await listStaff(ctx.businessId)).filter((s) => bookable.has(s.userId))
    .map((s, i) => ({ userId: s.userId, name: s.name.includes('@') ? `Team member ${i + 1}` : s.name.split(/\s+/)[0] }));
  return {
    business: { id: ctx.businessId, name: biz?.name ?? '', logoUrl: biz?.logo_url ?? null, phone: biz?.phone ?? null, address: biz?.address ?? null, website: biz?.website ?? null },
    timezone: settings.timezone,
    enquiriesOpen: settings.publicEnquiryEnabled,
    bookingOpen: settings.publicBookingEnabled && services.length > 0,
    services: services.map((s) => ({ id: s.id, name: s.name, description: s.description, durationMinutes: s.durationMinutes, priceCents: s.priceCents })),
    staff,
  };
}

/** In-app notice to the owner; Jarvis hears it only if the business let Jarvis in. */
export async function tellBusiness(businessId: string, title: string, content: string, jarvisType: string, entityId?: string) {
  await db`
    INSERT INTO notifications (user_id, type, title, content)
    SELECT user_id, 'operations', ${title}, ${content} FROM businesses WHERE id = ${businessId} AND user_id IS NOT NULL
  `.catch(() => {});
  const settings = await getSettings(businessId).catch(() => null);
  if (settings && settings.jarvisLevel !== 'off') {
    const [biz] = await db`SELECT COALESCE(company_name, name) AS name FROM businesses WHERE id = ${businessId}`;
    await notifyJarvis({ type: jarvisType, title: `${biz?.name ?? 'A business'}: ${title}`, body: content, entityId });
  }
}
