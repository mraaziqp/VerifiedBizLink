import { NextRequest, NextResponse } from 'next/server';
import { resolveARPCaller, ARPTenantForbiddenError } from '@/lib/arp/auth';
import { createLead, listLeads, getAttributedLead } from '@/lib/arp/leads-adapter';
import { withAttribution } from '@/lib/arp/provenance';
import type { LeadStatus, ARPAppId } from '@/lib/arp/types';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const caller = await resolveARPCaller(request);
    const searchParams = request.nextUrl.searchParams;
    const status = (searchParams.get('status') || undefined) as LeadStatus | undefined;
    const originAppId = (searchParams.get('originAppId') || undefined) as ARPAppId | undefined;

    const leads = await listLeads(caller.businessId, { status, originAppId });
    return NextResponse.json(withAttribution('leads', { leads }));
  } catch (err: any) {
    const status = err.status || 500;
    return NextResponse.json(
      { error: err.message || 'Failed to list leads' },
      { status }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const targetBusinessId = body.businessId;

    if (!targetBusinessId) {
      return NextResponse.json({ error: 'businessId is required.' }, { status: 400 });
    }

    if (!body.customerName || !body.customerEmail) {
      return NextResponse.json({ error: 'customerName and customerEmail are required.' }, { status: 400 });
    }

    // Public inquiry intake allowed; if auth header present, validate caller
    let originAppId: ARPAppId = 'verifiedbizlink';
    try {
      const caller = await resolveARPCaller(request, targetBusinessId);
      originAppId = caller.appId;
    } catch (authErr) {
      if (authErr instanceof ARPTenantForbiddenError) {
        return NextResponse.json({ error: authErr.message }, { status: 403 });
      }
      // Unauthenticated public form submission
      originAppId = (request.headers.get('x-arp-app-id') || 'verifiedbizlink').toLowerCase() as ARPAppId;
    }

    const lead = await createLead({
      businessId: targetBusinessId,
      originAppId,
      customerName: body.customerName,
      customerEmail: body.customerEmail,
      customerPhone: body.customerPhone,
      source: body.source || 'website_inquiry',
      serviceType: body.serviceType,
      description: body.description,
      estimatedValueCents: body.estimatedValueCents,
      currency: body.currency,
      customFields: body.customFields,
    });

    return NextResponse.json(getAttributedLead(lead), { status: 201 });
  } catch (err: any) {
    const status = err.status || 500;
    return NextResponse.json(
      { error: err.message || 'Failed to create lead' },
      { status }
    );
  }
}
