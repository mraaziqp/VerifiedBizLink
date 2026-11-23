import { NextRequest, NextResponse } from 'next/server';
import { resolveARPCaller } from '@/lib/arp/auth';
import { getBooking, recordConditionLog, getAttributedBooking } from '@/lib/arp/bookings-adapter';
import db from '@/lib/db';
import { recordARPEvent } from '@/lib/arp/events';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const caller = await resolveARPCaller(request);
    const { id } = await context.params;

    const booking = await getBooking(caller.businessId, id);
    if (!booking) {
      return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });
    }

    return NextResponse.json(getAttributedBooking(booking));
  } catch (err: unknown) {
    const errorObj = err as { status?: number; message?: string };
    const status = errorObj.status || 500;
    return NextResponse.json({ error: errorObj.message || 'Internal server error' }, { status });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const caller = await resolveARPCaller(request);
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));

    const booking = await getBooking(caller.businessId, id);
    if (!booking) {
      return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });
    }

    const now = new Date().toISOString();

    if (body.action === 'condition_log') {
      if (!body.type || !body.status) {
        return NextResponse.json({ error: 'type and status are required for condition log.' }, { status: 400 });
      }
      const updated = await recordConditionLog(caller.businessId, id, {
        type: body.type,
        status: body.status,
        notes: body.notes,
        photoUrls: body.photoUrls,
      });
      return NextResponse.json(getAttributedBooking(updated));
    }

    if (body.status === 'cancelled') {
      await db`
        UPDATE arp_bookings SET status = 'cancelled', updated_at = ${now}
        WHERE business_id = ${caller.businessId} AND id = ${id}
      `;
      await recordARPEvent('booking.cancelled', caller.businessId, booking.originAppId, id, {
        reason: body.reason || 'User cancelled',
      });
      const updated = await getBooking(caller.businessId, id);
      return NextResponse.json(getAttributedBooking(updated!));
    }

    return NextResponse.json({ error: 'No valid action provided.' }, { status: 400 });
  } catch (err: unknown) {
    const errorObj = err as { status?: number; message?: string };
    const status = errorObj.status || 500;
    return NextResponse.json({ error: errorObj.message || 'Internal server error' }, { status });
  }
}
