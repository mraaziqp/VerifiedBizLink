import { NextRequest, NextResponse } from 'next/server';
import { resolveARPCaller } from '@/lib/arp/auth';
import {
  createBooking,
  listBookings,
  checkSlotAvailability,
  getAttributedBooking,
  ARPBookingConflictError,
} from '@/lib/arp/bookings-adapter';
import { withAttribution } from '@/lib/arp/provenance';
import type { BookingStatus } from '@/lib/arp/types';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const caller = await resolveARPCaller(request);
    const searchParams = request.nextUrl.searchParams;

    // Check availability mode
    if (searchParams.get('checkAvailability') === 'true') {
      const startDate = searchParams.get('startDate');
      const endDate = searchParams.get('endDate');
      const resourceId = searchParams.get('resourceId') || undefined;

      if (!startDate || !endDate) {
        return NextResponse.json({ error: 'startDate and endDate are required.' }, { status: 400 });
      }

      const available = await checkSlotAvailability(caller.businessId, startDate, endDate, resourceId);
      return NextResponse.json(withAttribution('bookings', { available, startDate, endDate }));
    }

    const status = (searchParams.get('status') || undefined) as BookingStatus | undefined;
    const startDate = searchParams.get('startDate') || undefined;
    const endDate = searchParams.get('endDate') || undefined;

    const bookings = await listBookings(caller.businessId, { status, startDate, endDate });
    return NextResponse.json(withAttribution('bookings', { bookings }));
  } catch (err: unknown) {
    const errorObj = err as { status?: number; message?: string };
    const status = errorObj.status || 500;
    return NextResponse.json({ error: errorObj.message || 'Internal server error' }, { status });
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await resolveARPCaller(request);
    const body = await request.json().catch(() => ({}));

    if (!body.serviceName || !body.customerName || !body.customerEmail || !body.startDate || !body.endDate) {
      return NextResponse.json(
        { error: 'serviceName, customerName, customerEmail, startDate and endDate are required.' },
        { status: 400 }
      );
    }

    const booking = await createBooking({
      businessId: caller.businessId,
      originAppId: caller.appId,
      quoteId: body.quoteId,
      resourceId: body.resourceId,
      serviceName: body.serviceName,
      customerName: body.customerName,
      customerEmail: body.customerEmail,
      customerPhone: body.customerPhone,
      startDate: body.startDate,
      endDate: body.endDate,
      totalAmountCents: body.totalAmountCents,
      depositAmountCents: body.depositAmountCents,
      currency: body.currency,
      notes: body.notes,
    });

    return NextResponse.json(getAttributedBooking(booking), { status: 201 });
  } catch (err: unknown) {
    if (err instanceof ARPBookingConflictError) {
      return NextResponse.json({ error: err.message, code: 'SLOT_UNAVAILABLE' }, { status: 409 });
    }
    const errorObj = err as { status?: number; message?: string };
    const status = errorObj.status || 500;
    return NextResponse.json({ error: errorObj.message || 'Internal server error' }, { status });
  }
}
