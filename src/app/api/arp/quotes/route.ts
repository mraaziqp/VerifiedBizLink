import { NextRequest, NextResponse } from 'next/server';
import { resolveARPCaller } from '@/lib/arp/auth';
import { createQuote, listQuotes, getAttributedQuote } from '@/lib/arp/quotes-adapter';
import { withAttribution } from '@/lib/arp/provenance';
import type { QuoteStatus } from '@/lib/arp/types';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const caller = await resolveARPCaller(request);
    const searchParams = request.nextUrl.searchParams;
    const status = (searchParams.get('status') || undefined) as QuoteStatus | undefined;

    const quotes = await listQuotes(caller.businessId, { status });
    return NextResponse.json(withAttribution('quotes', { quotes }));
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

    if (!body.client || !body.client.name || !body.client.email) {
      return NextResponse.json({ error: 'Client name and email are required.' }, { status: 400 });
    }

    if (!Array.isArray(body.lineItems) || body.lineItems.length === 0) {
      return NextResponse.json({ error: 'At least one lineItem is required.' }, { status: 400 });
    }

    const quote = await createQuote({
      businessId: caller.businessId,
      originAppId: caller.appId,
      leadId: body.leadId,
      quoteNumber: body.quoteNumber,
      client: body.client,
      branding: body.branding,
      lineItems: body.lineItems,
      vatRatePercent: body.vatRatePercent != null ? Number(body.vatRatePercent) : 15.0,
      currency: body.currency || 'ZAR',
      milestones: body.milestones,
      notes: body.notes,
      terms: body.terms,
      validDays: body.validDays,
    });

    return NextResponse.json(getAttributedQuote(quote), { status: 201 });
  } catch (err: unknown) {
    const errorObj = err as { status?: number; message?: string };
    const status = errorObj.status || 500;
    return NextResponse.json({ error: errorObj.message || 'Internal server error' }, { status });
  }
}
