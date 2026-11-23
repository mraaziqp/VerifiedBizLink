import { NextRequest, NextResponse } from 'next/server';
import { resolveARPCaller } from '@/lib/arp/auth';
import { verifyHandoverPin, getAttributedBooking, ARPInvalidPinError } from '@/lib/arp/bookings-adapter';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const caller = await resolveARPCaller(request);
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));

    if (!body.pin || typeof body.pin !== 'string') {
      return NextResponse.json({ error: 'Handover verification PIN is required.' }, { status: 400 });
    }

    const result = await verifyHandoverPin(
      caller.businessId,
      id,
      body.pin,
      body.notes
    );

    return NextResponse.json(
      getAttributedBooking({
        ...result.booking,
      })
    );
  } catch (err: any) {
    if (err instanceof ARPInvalidPinError) {
      return NextResponse.json({ error: err.message, code: 'INVALID_HANDOVER_PIN' }, { status: 403 });
    }
    const status = err.status || 500;
    return NextResponse.json({ error: err.message }, { status });
  }
}
