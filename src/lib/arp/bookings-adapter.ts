/**
 * ARP Cloud Solutions — Appointments & Bookings Adapter
 * 
 * Provenance: Derived from ShareHub's Drizzle PostgreSQL engine (CommunityMarketPlace)
 * and Spark & Spanner's workshop scheduling.
 * Attribution: "Bookings powered by ShareHub • Built on ARP Cloud Solutions"
 */

import { randomBytes, randomUUID } from 'crypto';
import db from '@/lib/db';
import type { Booking, BookingStatus, DisputeStatus, ConditionLog, CreateBookingInput, ARPAppId } from './types';
import { recordARPEvent } from './events';
import { withAttribution } from './provenance';

export class ARPBookingConflictError extends Error {
  constructor(message = 'Slot unavailable: an overlapping appointment or booking already exists.') {
    super(message);
    this.name = 'ARPBookingConflictError';
  }
}

export class ARPInvalidPinError extends Error {
  constructor(message = 'Invalid Handover PIN. Please check the code provided by the customer.') {
    super(message);
    this.name = 'ARPInvalidPinError';
  }
}

let bookingsTableEnsured = false;

export async function ensureBookingsTable(): Promise<void> {
  if (bookingsTableEnsured) return;
  await db`
    CREATE TABLE IF NOT EXISTS arp_bookings (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      origin_app_id TEXT NOT NULL DEFAULT 'sharehub',
      quote_id TEXT,
      resource_id TEXT,
      service_name TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      customer_phone TEXT,
      start_date TIMESTAMPTZ NOT NULL,
      end_date TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed',
      dispute_status TEXT NOT NULL DEFAULT 'none',
      verification_code TEXT NOT NULL,
      handover_verified_at TIMESTAMPTZ,
      handover_notes TEXT,
      total_amount_cents INTEGER NOT NULL DEFAULT 0,
      deposit_amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'ZAR',
      condition_logs JSONB NOT NULL DEFAULT '[]'::jsonb,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_arp_bookings_business ON arp_bookings(business_id);
    CREATE INDEX IF NOT EXISTS idx_arp_bookings_dates ON arp_bookings(start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_arp_bookings_status ON arp_bookings(status);
    CREATE INDEX IF NOT EXISTS idx_arp_bookings_quote ON arp_bookings(quote_id);
  `;
  bookingsTableEnsured = true;
}

export function generateHandoverPin(): string {
  // 8 uppercase alphanumeric characters (ShareHub standard token)
  return randomBytes(4).toString('hex').toUpperCase();
}

function parseBookingRow(row: Record<string, unknown>): Booking {
  return {
    id: String(row.id),
    businessId: String(row.business_id),
    originAppId: row.origin_app_id as ARPAppId,
    quoteId: row.quote_id ? String(row.quote_id) : undefined,
    resourceId: row.resource_id ? String(row.resource_id) : undefined,
    serviceName: String(row.service_name),
    customerName: String(row.customer_name),
    customerEmail: String(row.customer_email),
    customerPhone: row.customer_phone ? String(row.customer_phone) : undefined,
    startDate: new Date(row.start_date as string | number | Date).toISOString(),
    endDate: new Date(row.end_date as string | number | Date).toISOString(),
    status: row.status as BookingStatus,
    disputeStatus: (row.dispute_status as DisputeStatus) || 'none',
    verificationCode: String(row.verification_code),
    handoverVerifiedAt: row.handover_verified_at ? new Date(row.handover_verified_at as string | number | Date).toISOString() : undefined,
    handoverNotes: row.handover_notes ? String(row.handover_notes) : undefined,
    totalAmountCents: Number(row.total_amount_cents || 0),
    depositAmountCents: Number(row.deposit_amount_cents || 0),
    currency: String(row.currency || 'ZAR'),
    conditionLogs: typeof row.condition_logs === 'string' ? JSON.parse(row.condition_logs) : ((row.condition_logs as ConditionLog[]) || []),
    notes: row.notes ? String(row.notes) : undefined,
    createdAt: new Date(row.created_at as string | number | Date).toISOString(),
    updatedAt: new Date(row.updated_at as string | number | Date).toISOString(),
  };
}

/**
 * Checks for schedule overlaps to prevent double-bookings.
 */
export async function checkSlotAvailability(
  businessId: string,
  startDateIso: string,
  endDateIso: string,
  resourceId?: string,
  excludeBookingId?: string
): Promise<boolean> {
  await ensureBookingsTable();

  let rows: Record<string, unknown>[];

  if (resourceId) {
    rows = await db`
      SELECT id FROM arp_bookings
      WHERE business_id = ${businessId}
        AND resource_id = ${resourceId}
        AND status IN ('confirmed', 'active', 'pending_handover', 'pending_payment')
        AND start_date < ${endDateIso}::timestamptz
        AND end_date > ${startDateIso}::timestamptz
        AND (${excludeBookingId || null}::text IS NULL OR id != ${excludeBookingId || ''})
      LIMIT 1
    `;
  } else {
    rows = await db`
      SELECT id FROM arp_bookings
      WHERE business_id = ${businessId}
        AND status IN ('confirmed', 'active', 'pending_handover', 'pending_payment')
        AND start_date < ${endDateIso}::timestamptz
        AND end_date > ${startDateIso}::timestamptz
        AND (${excludeBookingId || null}::text IS NULL OR id != ${excludeBookingId || ''})
      LIMIT 1
    `;
  }

  return rows.length === 0;
}

export async function createBooking(input: CreateBookingInput): Promise<Booking> {
  await ensureBookingsTable();

  // 1. Double-booking prevention check
  const isAvailable = await checkSlotAvailability(
    input.businessId,
    input.startDate,
    input.endDate,
    input.resourceId
  );

  if (!isAvailable) {
    throw new ARPBookingConflictError(
      `Selected time slot (${input.startDate} to ${input.endDate}) conflicts with an existing booking.`
    );
  }

  const id = `book-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const originAppId = input.originAppId || 'sharehub';
  const verificationCode = generateHandoverPin();

  await db`
    INSERT INTO arp_bookings (
      id, business_id, origin_app_id, quote_id, resource_id, service_name,
      customer_name, customer_email, customer_phone, start_date, end_date,
      status, dispute_status, verification_code, total_amount_cents,
      deposit_amount_cents, currency, condition_logs, notes, created_at, updated_at
    ) VALUES (
      ${id}, ${input.businessId}, ${originAppId}, ${input.quoteId || null},
      ${input.resourceId || null}, ${input.serviceName}, ${input.customerName},
      ${input.customerEmail}, ${input.customerPhone || null}, ${input.startDate}::timestamptz,
      ${input.endDate}::timestamptz, 'confirmed', 'none', ${verificationCode},
      ${input.totalAmountCents || 0}, ${input.depositAmountCents || 0},
      ${input.currency || 'ZAR'}, '[]'::jsonb, ${input.notes || null},
      ${now}, ${now}
    )
  `;

  // If created from a quote, link the quote
  if (input.quoteId) {
    await db`
      UPDATE arp_quotes SET converted_to_booking_id = ${id}, status = 'accepted', updated_at = ${now}
      WHERE id = ${input.quoteId} AND business_id = ${input.businessId}
    `.catch(() => {});
  }

  await recordARPEvent('booking.confirmed', input.businessId, originAppId, id, {
    serviceName: input.serviceName,
    customerName: input.customerName,
    startDate: input.startDate,
  });

  return getBooking(input.businessId, id) as Promise<Booking>;
}

export async function listBookings(
  businessId: string,
  options: { status?: BookingStatus; startDate?: string; endDate?: string; limit?: number } = {}
): Promise<Booking[]> {
  await ensureBookingsTable();

  const limit = options.limit || 50;
  let rows: Record<string, unknown>[];

  if (options.status) {
    rows = await db`
      SELECT * FROM arp_bookings
      WHERE business_id = ${businessId} AND status = ${options.status}
      ORDER BY start_date ASC LIMIT ${limit}
    `;
  } else if (options.startDate && options.endDate) {
    rows = await db`
      SELECT * FROM arp_bookings
      WHERE business_id = ${businessId}
        AND start_date >= ${options.startDate}::timestamptz
        AND end_date <= ${options.endDate}::timestamptz
      ORDER BY start_date ASC LIMIT ${limit}
    `;
  } else {
    rows = await db`
      SELECT * FROM arp_bookings
      WHERE business_id = ${businessId}
      ORDER BY start_date ASC LIMIT ${limit}
    `;
  }

  return rows.map(parseBookingRow);
}

export async function getBooking(businessId: string, bookingId: string): Promise<Booking | null> {
  await ensureBookingsTable();

  const [row] = await db`
    SELECT * FROM arp_bookings
    WHERE business_id = ${businessId} AND id = ${bookingId}
    LIMIT 1
  `;

  return row ? parseBookingRow(row) : null;
}

/**
 * Validates the customer's Handover PIN upon arrival or equipment dispatch.
 * (ShareHub Core Security Mechanism)
 */
export async function verifyHandoverPin(
  businessId: string,
  bookingId: string,
  pin: string,
  handoverNotes?: string
): Promise<{ verified: boolean; booking: Booking }> {
  await ensureBookingsTable();

  const booking = await getBooking(businessId, bookingId);
  if (!booking) {
    throw new Error(`Booking ${bookingId} not found for business ${businessId}`);
  }

  const normalizedInput = pin.trim().toUpperCase();
  const normalizedExpected = booking.verificationCode.trim().toUpperCase();

  if (normalizedInput !== normalizedExpected) {
    throw new ARPInvalidPinError();
  }

  const now = new Date().toISOString();
  await db`
    UPDATE arp_bookings
    SET status = 'active',
        handover_verified_at = ${now},
        handover_notes = ${handoverNotes || null},
        updated_at = ${now}
    WHERE business_id = ${businessId} AND id = ${bookingId}
  `;

  await recordARPEvent('booking.handover_verified', businessId, booking.originAppId, bookingId, {
    verifiedAt: now,
    handoverNotes,
  });

  const updated = (await getBooking(businessId, bookingId)) as Booking;
  return { verified: true, booking: updated };
}

/**
 * Records pre-handover or post-return condition inspection log.
 */
export async function recordConditionLog(
  businessId: string,
  bookingId: string,
  log: Omit<ConditionLog, 'id' | 'loggedAt'>
): Promise<Booking> {
  await ensureBookingsTable();

  const booking = await getBooking(businessId, bookingId);
  if (!booking) {
    throw new Error(`Booking ${bookingId} not found`);
  }

  const newLog: ConditionLog = {
    ...log,
    id: `cond-${randomUUID().slice(0, 8)}`,
    loggedAt: new Date().toISOString(),
  };

  const updatedLogs = [...booking.conditionLogs, newLog];
  const logsJson = JSON.stringify(updatedLogs);
  const now = new Date().toISOString();

  await db`
    UPDATE arp_bookings
    SET condition_logs = ${logsJson}::jsonb, updated_at = ${now}
    WHERE business_id = ${businessId} AND id = ${bookingId}
  `;

  return getBooking(businessId, bookingId) as Promise<Booking>;
}

export function getAttributedBooking(booking: Booking) {
  return withAttribution('bookings', booking as unknown as Record<string, unknown>);
}
