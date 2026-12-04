import { z } from 'zod';
import db, { withTransaction } from '@/lib/db';
import { assertCan, type OpsContext } from './access';
import { audit } from './audit';
import { invalid, notFound } from './errors';
import { isValidTimeZone } from './time';

export type JarvisLevel = 'off' | 'observe' | 'assist' | 'execute';

export interface OpsSettings {
  timezone: string;
  currency: string;
  vatRegistered: boolean;
  vatRateBps: number;
  vatNumber: string | null;
  quotePrefix: string;
  quoteValidDays: number;
  quoteTerms: string | null;
  bookingSlotMinutes: number;
  bookingNoticeMinutes: number;
  bookingHorizonDays: number;
  publicBookingEnabled: boolean;
  publicEnquiryEnabled: boolean;
  reminderHoursBefore: number;
  jarvisLevel: JarvisLevel;
}

const toSettings = (r: Record<string, unknown>): OpsSettings => ({
  timezone: String(r.timezone),
  currency: String(r.currency),
  vatRegistered: Boolean(r.vat_registered),
  vatRateBps: Number(r.vat_rate_bps),
  vatNumber: (r.vat_number as string) || null,
  quotePrefix: String(r.quote_prefix),
  quoteValidDays: Number(r.quote_valid_days),
  quoteTerms: (r.quote_terms as string) || null,
  bookingSlotMinutes: Number(r.booking_slot_minutes),
  bookingNoticeMinutes: Number(r.booking_notice_minutes),
  bookingHorizonDays: Number(r.booking_horizon_days),
  publicBookingEnabled: Boolean(r.public_booking_enabled),
  publicEnquiryEnabled: Boolean(r.public_enquiry_enabled),
  reminderHoursBefore: Number(r.reminder_hours_before),
  jarvisLevel: r.jarvis_level as JarvisLevel,
});

/**
 * The business's settings, created on first use. VAT starts from what the
 * business already told the POS (registered or not, the rate, the number),
 * so a quote never shows VAT for a business that does not charge it.
 */
export async function getSettings(businessId: string): Promise<OpsSettings> {
  const [row] = await db`SELECT * FROM ops_settings WHERE business_id = ${businessId}`;
  if (row) return toSettings(row);

  const [pos] = await db`SELECT vat_registered, tax_rate_percent, vat_number FROM pos_settings WHERE business_id = ${businessId}`.catch(() => []);
  const [biz] = await db`SELECT vat_number FROM businesses WHERE id = ${businessId}`;
  const vatNumber = (pos?.vat_number || biz?.vat_number || '').trim() || null;
  const vatRegistered = pos ? Boolean(pos.vat_registered) : Boolean(vatNumber);
  const vatRateBps = pos?.tax_rate_percent != null ? Math.round(Number(pos.tax_rate_percent) * 100) : 1500;
  await db`
    INSERT INTO ops_settings (business_id, vat_registered, vat_rate_bps, vat_number)
    VALUES (${businessId}, ${vatRegistered}, ${vatRateBps}, ${vatNumber})
    ON CONFLICT (business_id) DO NOTHING
  `;
  const [created] = await db`SELECT * FROM ops_settings WHERE business_id = ${businessId}`;
  return toSettings(created);
}

export const settingsPatchSchema = z.object({
  timezone: z.string().refine(isValidTimeZone, 'Unknown time zone').optional(),
  vatRegistered: z.boolean().optional(),
  vatRateBps: z.number().int().min(0).max(10000).optional(),
  vatNumber: z.string().trim().max(40).nullable().optional(),
  quotePrefix: z.string().trim().regex(/^[A-Za-z0-9-]{1,10}$/, '1-10 letters, digits or -').optional(),
  quoteValidDays: z.number().int().min(1).max(365).optional(),
  quoteTerms: z.string().max(4000).nullable().optional(),
  bookingSlotMinutes: z.number().int().min(5).max(240).optional(),
  bookingNoticeMinutes: z.number().int().min(0).max(60 * 24 * 14).optional(),
  bookingHorizonDays: z.number().int().min(1).max(365).optional(),
  publicBookingEnabled: z.boolean().optional(),
  publicEnquiryEnabled: z.boolean().optional(),
  reminderHoursBefore: z.number().int().min(0).max(168).optional(),
  jarvisLevel: z.enum(['off', 'observe', 'assist', 'execute']).optional(),
}).strict();

export async function updateSettings(ctx: OpsContext, input: unknown): Promise<OpsSettings> {
  assertCan(ctx, 'settings.write');
  const patch = settingsPatchSchema.parse(input);
  if (patch.jarvisLevel !== undefined) assertCan(ctx, 'jarvis.configure');
  const before = await getSettings(ctx.businessId);
  const next = { ...before, ...patch };
  await withTransaction(async (tx) => {
    await tx`
      UPDATE ops_settings SET
        timezone = ${next.timezone}, vat_registered = ${next.vatRegistered}, vat_rate_bps = ${next.vatRateBps},
        vat_number = ${next.vatNumber ?? null}, quote_prefix = ${next.quotePrefix}, quote_valid_days = ${next.quoteValidDays},
        quote_terms = ${next.quoteTerms ?? null}, booking_slot_minutes = ${next.bookingSlotMinutes},
        booking_notice_minutes = ${next.bookingNoticeMinutes}, booking_horizon_days = ${next.bookingHorizonDays},
        public_booking_enabled = ${next.publicBookingEnabled}, public_enquiry_enabled = ${next.publicEnquiryEnabled},
        reminder_hours_before = ${next.reminderHoursBefore}, jarvis_level = ${next.jarvisLevel}, updated_at = NOW()
      WHERE business_id = ${ctx.businessId}
    `;
    const changed = Object.fromEntries(Object.entries(patch).filter(([k, v]) => before[k as keyof OpsSettings] !== v));
    if (Object.keys(changed).length) {
      await audit(ctx, patch.jarvisLevel !== undefined && patch.jarvisLevel !== before.jarvisLevel ? 'settings.jarvis_level' : 'settings.update', 'settings', null,
        { changed, previous: Object.fromEntries(Object.keys(changed).map((k) => [k, before[k as keyof OpsSettings]])) }, tx);
    }
  });
  return getSettings(ctx.businessId);
}

/* ─── services ─── */

export interface OpsService {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  bufferMinutes: number;
  priceCents: number | null;
  bookableOnline: boolean;
  isActive: boolean;
}

const toService = (r: Record<string, unknown>): OpsService => ({
  id: String(r.id),
  name: String(r.name),
  description: (r.description as string) || null,
  durationMinutes: Number(r.duration_minutes),
  bufferMinutes: Number(r.buffer_minutes),
  priceCents: r.price_cents == null ? null : Number(r.price_cents),
  bookableOnline: Boolean(r.bookable_online),
  isActive: Boolean(r.is_active),
});

export async function listServices(businessId: string, opts: { includeInactive?: boolean } = {}): Promise<OpsService[]> {
  const rows = opts.includeInactive
    ? await db`SELECT * FROM ops_services WHERE business_id = ${businessId} ORDER BY is_active DESC, name`
    : await db`SELECT * FROM ops_services WHERE business_id = ${businessId} AND is_active ORDER BY name`;
  return rows.map(toService);
}

export async function getService(businessId: string, id: string): Promise<OpsService | null> {
  const [row] = await db`SELECT * FROM ops_services WHERE business_id = ${businessId} AND id = ${id}`;
  return row ? toService(row) : null;
}

const serviceFields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullable(),
  durationMinutes: z.number().int().min(5).max(1440),
  bufferMinutes: z.number().int().min(0).max(240),
  priceCents: z.number().int().min(0).max(1_000_000_000).nullable(),
  bookableOnline: z.boolean(),
  isActive: z.boolean(),
};
export const serviceCreateSchema = z.object({
  ...serviceFields,
  description: serviceFields.description.optional(),
  bufferMinutes: serviceFields.bufferMinutes.default(0),
  priceCents: serviceFields.priceCents.optional(),
  bookableOnline: serviceFields.bookableOnline.default(true),
  isActive: serviceFields.isActive.default(true),
}).strict();
export const servicePatchSchema = z.object(serviceFields).partial().strict();

export async function createService(ctx: OpsContext, input: unknown): Promise<OpsService> {
  assertCan(ctx, 'settings.write');
  const s = serviceCreateSchema.parse(input);
  return withTransaction(async (tx) => {
    const [row] = await tx`
      INSERT INTO ops_services (business_id, name, description, duration_minutes, buffer_minutes, price_cents, bookable_online, is_active)
      VALUES (${ctx.businessId}, ${s.name}, ${s.description ?? null}, ${s.durationMinutes}, ${s.bufferMinutes}, ${s.priceCents ?? null}, ${s.bookableOnline}, ${s.isActive})
      RETURNING *
    `;
    await audit(ctx, 'service.create', 'service', String(row.id), { name: s.name, priceCents: s.priceCents ?? null }, tx);
    return toService(row);
  });
}

export async function updateService(ctx: OpsContext, id: string, input: unknown): Promise<OpsService> {
  assertCan(ctx, 'settings.write');
  const patch = servicePatchSchema.parse(input);
  const before = await getService(ctx.businessId, id);
  if (!before) throw notFound('Service');
  const s = { ...before, ...patch };
  return withTransaction(async (tx) => {
    const [row] = await tx`
      UPDATE ops_services SET name = ${s.name}, description = ${s.description}, duration_minutes = ${s.durationMinutes},
        buffer_minutes = ${s.bufferMinutes}, price_cents = ${s.priceCents}, bookable_online = ${s.bookableOnline},
        is_active = ${s.isActive}, updated_at = NOW()
      WHERE business_id = ${ctx.businessId} AND id = ${id} RETURNING *
    `;
    await audit(ctx, 'service.update', 'service', id, { patch, previous: before }, tx);
    return toService(row);
  });
}

/* ─── working hours & time off ─── */

export interface HoursBlock { weekday: number; startMinute: number; endMinute: number }

export const hoursSchema = z.array(z.object({
  weekday: z.number().int().min(0).max(6),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
}).refine((b) => b.endMinute > b.startMinute, 'end must be after start')).max(70);

/** Hours for the business (userId null) or one staff member. */
export async function getHours(businessId: string, userId: string | null): Promise<HoursBlock[]> {
  const rows = userId
    ? await db`SELECT weekday, start_minute, end_minute FROM ops_working_hours WHERE business_id = ${businessId} AND user_id = ${userId} ORDER BY weekday, start_minute`
    : await db`SELECT weekday, start_minute, end_minute FROM ops_working_hours WHERE business_id = ${businessId} AND user_id IS NULL ORDER BY weekday, start_minute`;
  return rows.map((r) => ({ weekday: Number(r.weekday), startMinute: Number(r.start_minute), endMinute: Number(r.end_minute) }));
}

export async function setHours(ctx: OpsContext, userId: string | null, input: unknown): Promise<HoursBlock[]> {
  assertCan(ctx, 'settings.write');
  const blocks = hoursSchema.parse(input);
  for (const day of [0, 1, 2, 3, 4, 5, 6]) {
    const sorted = blocks.filter((b) => b.weekday === day).sort((a, b) => a.startMinute - b.startMinute);
    for (let i = 1; i < sorted.length; i++) if (sorted[i].startMinute < sorted[i - 1].endMinute) throw invalid('Working hours on the same day overlap.');
  }
  if (userId) await assertStaffMember(ctx.businessId, userId);
  await withTransaction(async (tx) => {
    if (userId) await tx`DELETE FROM ops_working_hours WHERE business_id = ${ctx.businessId} AND user_id = ${userId}`;
    else await tx`DELETE FROM ops_working_hours WHERE business_id = ${ctx.businessId} AND user_id IS NULL`;
    for (const b of blocks) {
      await tx`INSERT INTO ops_working_hours (business_id, user_id, weekday, start_minute, end_minute) VALUES (${ctx.businessId}, ${userId}, ${b.weekday}, ${b.startMinute}, ${b.endMinute})`;
    }
    await audit(ctx, 'hours.set', 'hours', userId, { userId, blocks }, tx);
  });
  return getHours(ctx.businessId, userId);
}

export const timeOffSchema = z.object({
  userId: z.string().uuid().nullable().optional(),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  reason: z.string().trim().max(200).optional(),
}).strict().refine((t) => Date.parse(t.endsAt) > Date.parse(t.startsAt), 'endsAt must be after startsAt');

export async function addTimeOff(ctx: OpsContext, input: unknown) {
  assertCan(ctx, 'settings.write');
  const t = timeOffSchema.parse(input);
  if (t.userId) await assertStaffMember(ctx.businessId, t.userId);
  return withTransaction(async (tx) => {
    const [row] = await tx`
      INSERT INTO ops_time_off (business_id, user_id, starts_at, ends_at, reason)
      VALUES (${ctx.businessId}, ${t.userId ?? null}, ${t.startsAt}, ${t.endsAt}, ${t.reason ?? null}) RETURNING id
    `;
    await audit(ctx, 'time_off.add', 'time_off', String(row.id), t, tx);
    return { id: String(row.id) };
  });
}

export async function removeTimeOff(ctx: OpsContext, id: string) {
  assertCan(ctx, 'settings.write');
  await withTransaction(async (tx) => {
    const rows = await tx`DELETE FROM ops_time_off WHERE business_id = ${ctx.businessId} AND id = ${id} RETURNING id`;
    if (!rows.length) throw notFound('Time off');
    await audit(ctx, 'time_off.remove', 'time_off', id, null, tx);
  });
}

export async function listTimeOff(businessId: string, fromIso: string, toIso: string) {
  const rows = await db`
    SELECT id, user_id, starts_at, ends_at, reason FROM ops_time_off
    WHERE business_id = ${businessId} AND ends_at > ${fromIso} AND starts_at < ${toIso} ORDER BY starts_at
  `;
  return rows.map((r) => ({ id: String(r.id), userId: r.user_id ? String(r.user_id) : null, startsAt: new Date(r.starts_at).toISOString(), endsAt: new Date(r.ends_at).toISOString(), reason: r.reason ?? null }));
}

/* ─── staff ─── */

export interface StaffMember { userId: string; name: string; role: string }

/** The owner plus active POS staff: the people who can be booked or assigned leads. */
export async function listStaff(businessId: string): Promise<StaffMember[]> {
  const owner = await db`
    SELECT u.id, COALESCE(NULLIF(u.full_name, ''), u.email) AS name FROM businesses b JOIN users u ON u.id = b.user_id WHERE b.id = ${businessId}
  `;
  const staff = await db`
    SELECT sr.user_id AS id, COALESCE(NULLIF(sr.display_name, ''), NULLIF(u.full_name, ''), u.email) AS name, sr.role
    FROM pos_staff_roles sr JOIN users u ON u.id = sr.user_id
    WHERE sr.business_id = ${businessId} AND sr.is_active = true ORDER BY name
  `.catch(() => []);
  const out: StaffMember[] = owner.map((o) => ({ userId: String(o.id), name: String(o.name), role: 'owner' }));
  for (const s of staff) if (!out.some((o) => o.userId === String(s.id))) out.push({ userId: String(s.id), name: String(s.name), role: String(s.role) });
  return out;
}

export async function assertStaffMember(businessId: string, userId: string): Promise<StaffMember> {
  const member = (await listStaff(businessId)).find((s) => s.userId === userId);
  if (!member) throw invalid('That person is not on this business’s staff.');
  return member;
}
