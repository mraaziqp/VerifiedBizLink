import { z } from 'zod';
import db, { withTransaction, type Sql } from '@/lib/db';
import { assertCan, type OpsContext } from './access';
import { audit } from './audit';
import { conflict, invalid, notFound, OpsError, pgCode } from './errors';
import { addActivity } from './leads';
import { appOrigin, emailHtml, hashPublicToken, newPublicToken, trySend } from './notify';
import { assertStaffMember, getHours, getService, getSettings, listStaff, type HoursBlock, type OpsSettings } from './settings';
import { addDays, formatLocal, isDateString, localDate, weekdayOf, zonedTimeToUtc } from './time';

export const BOOKING_STATUSES = ['confirmed', 'cancelled', 'completed', 'no_show'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export interface Booking {
  id: string; serviceId: string | null; serviceName: string; staffUserId: string | null; leadId: string | null; quoteId: string | null;
  customerName: string; customerEmail: string | null; customerPhone: string | null; startsAt: string; endsAt: string; blockedUntil: string;
  status: BookingStatus; source: string; notes: string | null; cancelReason: string | null; cancelledBy: string | null;
  reminderSentAt: string | null; createdAt: string; updatedAt: string;
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
export const toBooking = (r: Record<string, unknown>): Booking => ({
  id: String(r.id), serviceId: r.service_id ? String(r.service_id) : null, serviceName: String(r.service_name),
  staffUserId: r.staff_user_id ? String(r.staff_user_id) : null, leadId: r.lead_id ? String(r.lead_id) : null, quoteId: r.quote_id ? String(r.quote_id) : null,
  customerName: String(r.customer_name), customerEmail: (r.customer_email as string) || null, customerPhone: (r.customer_phone as string) || null,
  startsAt: iso(r.starts_at)!, endsAt: iso(r.ends_at)!, blockedUntil: iso(r.blocked_until)!, status: r.status as BookingStatus, source: String(r.source),
  notes: (r.notes as string) || null, cancelReason: (r.cancel_reason as string) || null, cancelledBy: (r.cancelled_by as string) || null,
  reminderSentAt: iso(r.reminder_sent_at), createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
});

/* ─── availability ─── */

/**
 * Who can be booked. If any staff member has their own working hours, the
 * business books by staff calendar and those people are the resources.
 * Otherwise there is one shared calendar (no staff member) on the business's
 * own hours.
 */
async function resources(businessId: string): Promise<Array<{ userId: string | null; hours: HoursBlock[] }>> {
  const staffRows = await db`SELECT DISTINCT user_id FROM ops_working_hours WHERE business_id = ${businessId} AND user_id IS NOT NULL`;
  if (staffRows.length) {
    const active = new Set((await listStaff(businessId)).map((s) => s.userId));
    const out = [];
    for (const r of staffRows) {
      const userId = String(r.user_id);
      if (active.has(userId)) out.push({ userId, hours: await getHours(businessId, userId) });
    }
    if (out.length) return out;
  }
  return [{ userId: null, hours: await getHours(businessId, null) }];
}

async function hoursFor(businessId: string, userId: string | null): Promise<HoursBlock[]> {
  if (userId) {
    const own = await getHours(businessId, userId);
    if (own.length) return own;
  }
  return getHours(businessId, null);
}

export const availabilitySchema = z.object({
  serviceId: z.string().uuid().optional(),
  durationMinutes: z.number().int().min(5).max(1440).optional(),
  from: z.string().refine(isDateString, 'from must be YYYY-MM-DD'),
  days: z.number().int().min(1).max(31).default(7),
  staffUserId: z.string().uuid().optional().nullable(),
}).strict().refine((a) => a.serviceId || a.durationMinutes, { message: 'serviceId or durationMinutes is needed', path: ['serviceId'] });

export interface Slot { startsAt: string; endsAt: string; staffUserId: string | null; label: string }

/**
 * Free start times: inside working hours, outside time off and existing
 * bookings (with the service's buffer after each), at least the booking
 * notice ahead and within the booking horizon. Times are the business's.
 */
export async function availableSlots(ctx: OpsContext, input: unknown, opts: { excludeBookingId?: string } = {}): Promise<{ timezone: string; slots: Slot[] }> {
  // Customers see open times (nothing about who booked them); everything else needs read access.
  if (ctx.role !== 'customer') assertCan(ctx, 'read');
  const a = availabilitySchema.parse(input);
  const settings = await getSettings(ctx.businessId);
  const service = a.serviceId ? await getService(ctx.businessId, a.serviceId) : null;
  if (a.serviceId && (!service || !service.isActive)) throw notFound('Service');
  if (ctx.role === 'customer' && service && !service.bookableOnline) throw invalid('That service cannot be booked online.');
  const duration = service?.durationMinutes ?? a.durationMinutes!;
  const buffer = service?.bufferMinutes ?? 0;

  let pool = await resources(ctx.businessId);
  if (a.staffUserId) {
    await assertStaffMember(ctx.businessId, a.staffUserId);
    pool = [{ userId: a.staffUserId, hours: await hoursFor(ctx.businessId, a.staffUserId) }];
  }

  const now = Date.now();
  const earliest = now + settings.bookingNoticeMinutes * 60000;
  const latest = now + settings.bookingHorizonDays * 86400000;
  const rangeStart = zonedTimeToUtc(a.from, 0, settings.timezone);
  const rangeEnd = zonedTimeToUtc(addDays(a.from, a.days), 0, settings.timezone);

  const [busy, off] = await Promise.all([
    db`SELECT staff_user_id, starts_at, blocked_until FROM ops_bookings
       WHERE business_id = ${ctx.businessId} AND status = 'confirmed' AND blocked_until > ${rangeStart.toISOString()} AND starts_at < ${rangeEnd.toISOString()}
         AND (${opts.excludeBookingId ?? null}::uuid IS NULL OR id <> ${opts.excludeBookingId ?? null}::uuid)`,
    db`SELECT user_id, starts_at, ends_at FROM ops_time_off
       WHERE business_id = ${ctx.businessId} AND ends_at > ${rangeStart.toISOString()} AND starts_at < ${rangeEnd.toISOString()}`,
  ]);
  const overlaps = (s: number, e: number, rows: Array<{ s: number; e: number }>) => rows.some((r) => r.s < e && s < r.e);

  const slots: Slot[] = [];
  for (const res of pool) {
    const taken = busy.filter((b) => (b.staff_user_id ? String(b.staff_user_id) : null) === res.userId)
      .map((b) => ({ s: new Date(b.starts_at).getTime(), e: new Date(b.blocked_until).getTime() }));
    const away = off.filter((t) => t.user_id == null || String(t.user_id) === res.userId)
      .map((t) => ({ s: new Date(t.starts_at).getTime(), e: new Date(t.ends_at).getTime() }));
    for (let d = 0; d < a.days; d++) {
      const date = addDays(a.from, d);
      for (const block of res.hours.filter((h) => h.weekday === weekdayOf(date))) {
        for (let m = block.startMinute; m + duration <= block.endMinute; m += settings.bookingSlotMinutes) {
          const start = zonedTimeToUtc(date, m, settings.timezone).getTime();
          const end = start + duration * 60000;
          if (start < earliest || start > latest) continue;
          if (overlaps(start, end + buffer * 60000, taken) || overlaps(start, end, away)) continue;
          slots.push({ startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), staffUserId: res.userId, label: formatLocal(new Date(start), settings.timezone) });
        }
      }
    }
  }
  slots.sort((x, y) => x.startsAt.localeCompare(y.startsAt) || String(x.staffUserId).localeCompare(String(y.staffUserId)));
  return { timezone: settings.timezone, slots };
}

/** Is this exact time bookable for this resource under the rules above? */
async function assertBookable(
  ctx: OpsContext, settings: OpsSettings, startsAt: Date, durationMinutes: number, staffUserId: string | null, serviceId: string | null, excludeBookingId?: string,
) {
  const date = localDate(startsAt, settings.timezone);
  const { slots } = await availableSlots(ctx, {
    ...(serviceId ? { serviceId } : { durationMinutes }), from: date, days: 1, ...(staffUserId ? { staffUserId } : {}),
  }, { excludeBookingId });
  const match = slots.find((s) => s.startsAt === startsAt.toISOString() && (staffUserId == null || s.staffUserId === staffUserId));
  if (!match) throw conflict('SLOT_UNAVAILABLE', 'That time is not available. Choose one of the open slots.');
  return match.staffUserId;
}

/* ─── creating & changing ─── */

const phone = z.string().trim().regex(/^[+0-9 ()-]{6,20}$/, 'Not a phone number');
export const bookingCreateSchema = z.object({
  serviceId: z.string().uuid().optional().nullable(),
  serviceName: z.string().trim().min(1).max(160).optional(),
  durationMinutes: z.number().int().min(5).max(1440).optional(),
  staffUserId: z.string().uuid().optional().nullable(),
  startsAt: z.string().datetime({ offset: true }),
  customerName: z.string().trim().min(1).max(160).optional(),
  customerEmail: z.string().trim().toLowerCase().email().max(200).optional().nullable(),
  customerPhone: phone.optional().nullable(),
  leadId: z.string().uuid().optional().nullable(),
  quoteId: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  notifyCustomer: z.boolean().default(true),
}).strict();

function slotTaken(err: unknown): never {
  if (pgCode(err) === '23P01') throw conflict('SLOT_TAKEN', 'That time was just booked by someone else. Choose another time.');
  throw err;
}

async function sendBookingEmail(ctx: OpsContext, b: Booking, tz: string, kind: 'confirmed' | 'rescheduled' | 'cancelled' | 'reminder', manageLink: string | null) {
  const when = formatLocal(b.startsAt, tz);
  const headings = { confirmed: 'Your booking is confirmed', rescheduled: 'Your booking has moved', cancelled: 'Your booking is cancelled', reminder: 'A reminder of your booking' };
  const lines = {
    confirmed: [`${b.serviceName} on ${when}.`],
    rescheduled: [`${b.serviceName} is now on ${when}.`],
    cancelled: [`${b.serviceName} on ${when} has been cancelled.${b.cancelReason ? ` Reason: ${b.cancelReason}` : ''}`],
    reminder: [`${b.serviceName} on ${when}. We look forward to seeing you.`],
  };
  return trySend(b.customerEmail, `${headings[kind]} — ${ctx.businessName}`, emailHtml({
    businessName: ctx.businessName,
    heading: headings[kind],
    paragraphs: [`Hi ${b.customerName},`, ...lines[kind]],
    button: manageLink && kind !== 'cancelled' ? { label: 'View or cancel your booking', href: manageLink } : undefined,
  }));
}

/**
 * Books a time. Customers and Jarvis can only take an open slot; staff can
 * book outside working hours. In every case the database refuses an overlap
 * on the same calendar (SLOT_TAKEN), so two people can never get one slot.
 */
export async function createBooking(ctx: OpsContext, input: unknown) {
  assertCan(ctx, 'bookings.write');
  const b = bookingCreateSchema.parse(input);
  const settings = await getSettings(ctx.businessId);
  const service = b.serviceId ? await getService(ctx.businessId, b.serviceId) : null;
  if (b.serviceId && (!service || !service.isActive)) throw notFound('Service');
  if (!service && (!b.serviceName || !b.durationMinutes)) throw invalid('Choose a service, or give serviceName and durationMinutes.');
  const duration = service?.durationMinutes ?? b.durationMinutes!;
  const buffer = service?.bufferMinutes ?? 0;
  const startsAt = new Date(b.startsAt);
  if (startsAt.getTime() < Date.now() - 5 * 60000 && ctx.actor.type !== 'user') throw invalid('That time has passed.');
  if (b.staffUserId) await assertStaffMember(ctx.businessId, b.staffUserId);

  let staffUserId = b.staffUserId ?? null;
  if (ctx.actor.type !== 'user') staffUserId = await assertBookable(ctx, settings, startsAt, duration, staffUserId, service?.id ?? null);

  const endsAt = new Date(startsAt.getTime() + duration * 60000);
  const blockedUntil = new Date(endsAt.getTime() + buffer * 60000);
  const { token, hash } = newPublicToken();
  const source = ctx.actor.type === 'customer' ? 'online' : ctx.actor.type === 'jarvis' ? 'jarvis' : b.quoteId ? 'quote' : 'staff';

  const booking = await withTransaction(async (tx) => {
    let customer = { name: b.customerName ?? null, email: b.customerEmail ?? null, phone: b.customerPhone ?? null };
    if (b.leadId) {
      const [lead] = await tx`SELECT customer_name, customer_email, customer_phone FROM ops_leads WHERE business_id = ${ctx.businessId} AND id = ${b.leadId}`;
      if (!lead) throw notFound('Lead');
      customer = { name: customer.name ?? lead.customer_name, email: customer.email ?? lead.customer_email ?? null, phone: customer.phone ?? lead.customer_phone ?? null };
    }
    if (b.quoteId) {
      const [quote] = await tx`SELECT status FROM ops_quotes WHERE business_id = ${ctx.businessId} AND id = ${b.quoteId}`;
      if (!quote) throw notFound('Quote');
    }
    if (!customer.name) throw invalid('customerName is needed (or a leadId to take it from).');
    if (!customer.email && !customer.phone) throw invalid('An email address or a phone number is needed.');

    const [row] = await tx`
      INSERT INTO ops_bookings (business_id, service_id, service_name, staff_user_id, lead_id, quote_id, customer_name, customer_email, customer_phone,
        starts_at, ends_at, blocked_until, source, notes, manage_token_hash, created_by_user_id)
      VALUES (${ctx.businessId}, ${service?.id ?? null}, ${service?.name ?? b.serviceName}, ${staffUserId}, ${b.leadId ?? null}, ${b.quoteId ?? null},
        ${customer.name}, ${customer.email}, ${customer.phone}, ${startsAt.toISOString()}, ${endsAt.toISOString()}, ${blockedUntil.toISOString()},
        ${source}, ${b.notes ?? null}, ${hash}, ${ctx.actor.type === 'user' ? ctx.actor.userId : null})
      RETURNING *
    `.catch(slotTaken);
    if (b.leadId) await addActivity(ctx, b.leadId, 'booking_created', null, { bookingId: String(row.id), startsAt: startsAt.toISOString(), service: row.service_name }, tx);
    await audit(ctx, 'booking.create', 'booking', String(row.id), { startsAt: startsAt.toISOString(), staffUserId, service: row.service_name, source }, tx);
    return toBooking(row);
  });

  const manageLink = `${appOrigin()}/booking/${token}`;
  const email = b.notifyCustomer ? await sendBookingEmail(ctx, booking, settings.timezone, 'confirmed', manageLink) : { sent: false };
  return { booking, manageLink: ctx.actor.type === 'customer' ? manageLink : undefined, emailed: email.sent };
}

export const rescheduleSchema = z.object({
  startsAt: z.string().datetime({ offset: true }),
  staffUserId: z.string().uuid().optional().nullable(),
  notifyCustomer: z.boolean().default(true),
}).strict();

export async function rescheduleBooking(ctx: OpsContext, id: string, input: unknown) {
  assertCan(ctx, 'bookings.write');
  const r = rescheduleSchema.parse(input);
  const settings = await getSettings(ctx.businessId);
  const [current] = await db`SELECT * FROM ops_bookings WHERE business_id = ${ctx.businessId} AND id = ${id}`;
  if (!current) throw notFound('Booking');
  const before = toBooking(current);
  if (before.status !== 'confirmed') throw conflict('NOT_CONFIRMED', `A booking that is ${before.status} cannot be moved.`);
  const service = before.serviceId ? await getService(ctx.businessId, before.serviceId) : null;
  const duration = (new Date(before.endsAt).getTime() - new Date(before.startsAt).getTime()) / 60000;
  const buffer = (new Date(before.blockedUntil).getTime() - new Date(before.endsAt).getTime()) / 60000;
  const startsAt = new Date(r.startsAt);
  let staffUserId = r.staffUserId !== undefined ? r.staffUserId : before.staffUserId;
  if (staffUserId) await assertStaffMember(ctx.businessId, staffUserId);
  // Its own current slot does not count against it.
  if (ctx.actor.type !== 'user') staffUserId = await assertBookable(ctx, settings, startsAt, duration, staffUserId, service?.id ?? null, id);
  const endsAt = new Date(startsAt.getTime() + duration * 60000);
  const blockedUntil = new Date(endsAt.getTime() + buffer * 60000);
  const { token, hash } = newPublicToken();

  const booking = await withTransaction(async (tx) => {
    const [row] = await tx`
      UPDATE ops_bookings SET starts_at = ${startsAt.toISOString()}, ends_at = ${endsAt.toISOString()}, blocked_until = ${blockedUntil.toISOString()},
        staff_user_id = ${staffUserId}, reminder_sent_at = NULL, manage_token_hash = ${hash}, updated_at = NOW()
      WHERE business_id = ${ctx.businessId} AND id = ${id} AND status = 'confirmed' RETURNING *
    `.catch(slotTaken);
    if (!row) throw conflict('NOT_CONFIRMED', 'This booking changed while you were editing it.');
    if (before.leadId) await addActivity(ctx, before.leadId, 'booking_rescheduled', null, { bookingId: id, from: before.startsAt, to: startsAt.toISOString() }, tx);
    await audit(ctx, 'booking.reschedule', 'booking', id, { from: before.startsAt, to: startsAt.toISOString(), staffFrom: before.staffUserId, staffTo: staffUserId }, tx);
    return toBooking(row);
  });
  const email = r.notifyCustomer ? await sendBookingEmail(ctx, booking, settings.timezone, 'rescheduled', `${appOrigin()}/booking/${token}`) : { sent: false };
  return { booking, emailed: email.sent };
}

export const cancelSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  notifyCustomer: z.boolean().default(true),
}).strict();

export async function cancelBooking(ctx: OpsContext, id: string, input: unknown = {}) {
  assertCan(ctx, 'bookings.write');
  const c = cancelSchema.parse(input);
  const settings = await getSettings(ctx.businessId);
  const booking = await withTransaction(async (tx) => {
    const [row] = await tx`
      UPDATE ops_bookings SET status = 'cancelled', cancel_reason = ${c.reason ?? null}, cancelled_by = ${ctx.actor.label}, manage_token_hash = NULL, updated_at = NOW()
      WHERE business_id = ${ctx.businessId} AND id = ${id} AND status = 'confirmed' RETURNING *
    `;
    if (!row) {
      const [exists] = await tx`SELECT status FROM ops_bookings WHERE business_id = ${ctx.businessId} AND id = ${id}`;
      if (!exists) throw notFound('Booking');
      throw conflict('NOT_CONFIRMED', `This booking is already ${exists.status}.`);
    }
    const b = toBooking(row);
    if (b.leadId) await addActivity(ctx, b.leadId, 'booking_cancelled', c.reason ?? null, { bookingId: id }, tx);
    await audit(ctx, 'booking.cancel', 'booking', id, { reason: c.reason ?? null, startsAt: b.startsAt }, tx);
    return b;
  });
  const email = c.notifyCustomer && ctx.actor.type !== 'customer' ? await sendBookingEmail(ctx, booking, settings.timezone, 'cancelled', null) : { sent: false };
  return { booking, emailed: email.sent };
}

/** After the appointment: it happened, or the customer did not come. */
export async function closeBooking(ctx: OpsContext, id: string, outcome: 'completed' | 'no_show') {
  assertCan(ctx, 'bookings.write');
  if (ctx.actor.type !== 'user') throw new OpsError(403, 'FORBIDDEN', 'Only staff can close a booking.');
  return withTransaction(async (tx) => {
    const [row] = await tx`
      UPDATE ops_bookings SET status = ${outcome}, updated_at = NOW()
      WHERE business_id = ${ctx.businessId} AND id = ${id} AND status = 'confirmed' AND starts_at <= NOW() RETURNING *
    `;
    if (!row) throw conflict('CANNOT_CLOSE', 'Only a confirmed booking whose start time has passed can be closed.');
    await audit(ctx, `booking.${outcome}`, 'booking', id, null, tx);
    return toBooking(row);
  });
}

export const bookingListSchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  status: z.enum(BOOKING_STATUSES).optional(),
  staffUserId: z.string().uuid().optional(),
  customer: z.string().trim().max(100).optional(),
  limit: z.number().int().min(1).max(500).default(200),
}).strict();

export async function listBookings(ctx: OpsContext, input: unknown = {}): Promise<Booking[]> {
  assertCan(ctx, 'read');
  const f = bookingListSchema.parse(input);
  const like = f.customer ? `%${f.customer.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const rows = await db`
    SELECT * FROM ops_bookings
    WHERE business_id = ${ctx.businessId}
      AND (${f.from ?? null}::timestamptz IS NULL OR ends_at > ${f.from ?? null}::timestamptz)
      AND (${f.to ?? null}::timestamptz IS NULL OR starts_at < ${f.to ?? null}::timestamptz)
      AND (${f.status ?? null}::text IS NULL OR status = ${f.status ?? null})
      AND (${f.staffUserId ?? null}::uuid IS NULL OR staff_user_id = ${f.staffUserId ?? null})
      AND (${like}::text IS NULL OR customer_name ILIKE ${like} OR customer_email ILIKE ${like} OR customer_phone ILIKE ${like})
    ORDER BY starts_at LIMIT ${f.limit}
  `;
  return rows.map(toBooking);
}

export async function getBooking(ctx: OpsContext, id: string): Promise<Booking> {
  assertCan(ctx, 'read');
  const [row] = await db`SELECT * FROM ops_bookings WHERE business_id = ${ctx.businessId} AND id = ${id}`;
  if (!row) throw notFound('Booking');
  return toBooking(row);
}

/* ─── the customer's link ─── */

async function bookingByToken(token: string, sql: Sql = db) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [row] = await sql`SELECT * FROM ops_bookings WHERE manage_token_hash = ${hashPublicToken(token)}`;
  return row ?? null;
}

export async function viewBookingByToken(token: string) {
  const row = await bookingByToken(token);
  if (!row) return null;
  const b = toBooking(row);
  const settings = await getSettings(String(row.business_id));
  const [biz] = await db`SELECT COALESCE(company_name, name) AS name, phone, address FROM businesses WHERE id = ${row.business_id}`;
  return {
    booking: { serviceName: b.serviceName, startsAt: b.startsAt, endsAt: b.endsAt, status: b.status, customerName: b.customerName, when: formatLocal(b.startsAt, settings.timezone) },
    business: { name: biz?.name ?? '', phone: biz?.phone ?? null, address: biz?.address ?? null },
    canCancel: b.status === 'confirmed' && new Date(b.startsAt).getTime() > Date.now(),
  };
}

export async function cancelByToken(token: string, input: unknown) {
  const row = await bookingByToken(token);
  if (!row) throw new OpsError(404, 'NOT_FOUND', 'This booking link is not valid any more.');
  if (new Date(row.starts_at).getTime() <= Date.now()) throw conflict('STARTED', 'This booking has already started.');
  const [biz] = await db`SELECT COALESCE(company_name, name) AS name FROM businesses WHERE id = ${row.business_id}`;
  const ctx: OpsContext = { businessId: String(row.business_id), businessName: String(biz?.name ?? ''), role: 'customer', actor: { type: 'customer', userId: null, label: `${row.customer_name} (online)` } };
  const { reason } = z.object({ reason: z.string().trim().max(500).optional() }).parse(input ?? {});
  const result = await cancelBooking(ctx, String(row.id), { reason: reason ?? 'Cancelled by the customer', notifyCustomer: false });
  return result.booking;
}

/* ─── reminders ─── */

/** Emails each confirmed booking once, reminder_hours_before its start. Each is claimed first, so overlapping runs never send twice. */
export async function sendDueReminders(limit = 100): Promise<{ sent: number; failed: number }> {
  const due = await db`
    SELECT b.id, b.business_id, s.timezone FROM ops_bookings b JOIN ops_settings s ON s.business_id = b.business_id
    WHERE b.status = 'confirmed' AND b.reminder_sent_at IS NULL AND b.customer_email IS NOT NULL AND s.reminder_hours_before > 0
      AND b.starts_at > NOW() AND b.starts_at <= NOW() + make_interval(hours => s.reminder_hours_before)
    ORDER BY b.starts_at LIMIT ${limit}
  `;
  let sent = 0;
  let failed = 0;
  for (const d of due) {
    const [row] = await db`UPDATE ops_bookings SET reminder_sent_at = NOW() WHERE id = ${d.id} AND reminder_sent_at IS NULL AND status = 'confirmed' RETURNING *`;
    if (!row) continue;
    const { token, hash } = newPublicToken();
    await db`UPDATE ops_bookings SET manage_token_hash = ${hash} WHERE id = ${d.id}`;
    const [biz] = await db`SELECT COALESCE(company_name, name) AS name FROM businesses WHERE id = ${d.business_id}`;
    const ctx: OpsContext = { businessId: String(d.business_id), businessName: String(biz?.name ?? ''), role: 'system', actor: { type: 'system', userId: null, label: 'Scheduled job' } };
    const result = await sendBookingEmail(ctx, toBooking(row), String(d.timezone), 'reminder', `${appOrigin()}/booking/${token}`);
    if (result.sent) {
      sent++;
      await audit(ctx, 'booking.reminder', 'booking', String(d.id), null);
    } else {
      failed++;
      await db`UPDATE ops_bookings SET reminder_sent_at = NULL WHERE id = ${d.id}`;
    }
  }
  return { sent, failed };
}
