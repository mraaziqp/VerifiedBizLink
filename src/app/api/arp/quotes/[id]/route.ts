import { NextRequest, NextResponse } from 'next/server';
import { resolveARPCaller } from '@/lib/arp/auth';
import { getQuote, updateQuoteStatus, getAttributedQuote } from '@/lib/arp/quotes-adapter';
import type { QuoteStatus } from '@/lib/arp/types';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const caller = await resolveARPCaller(request);
    const { id } = await context.params;

    const quote = await getQuote(caller.businessId, id);
    if (!quote) {
      return NextResponse.json({ error: 'Quote not found.' }, { status: 404 });
    }

    return NextResponse.json(getAttributedQuote(quote));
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

    if (!body.status) {
      return NextResponse.json({ error: 'Status is required.' }, { status: 400 });
    }

    const validStatuses: QuoteStatus[] = [
      'draft',
      'sent',
      'pending',
      'accepted',
      'declined',
      'expired',
      'cancelled',
    ];

    if (!validStatuses.includes(body.status)) {
      return NextResponse.json({ error: `Invalid status: ${body.status}` }, { status: 400 });
    }

    const updated = await updateQuoteStatus(caller.businessId, id, body.status);
    return NextResponse.json(getAttributedQuote(updated));
  } catch (err: unknown) {
    const errorObj = err as { status?: number; message?: string };
    const status = errorObj.status || 500;
    return NextResponse.json({ error: errorObj.message || 'Internal server error' }, { status });
  }
}
