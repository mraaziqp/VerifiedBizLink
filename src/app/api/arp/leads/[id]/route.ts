import { NextRequest, NextResponse } from 'next/server';
import { resolveARPCaller } from '@/lib/arp/auth';
import { getLead, updateLeadStatus, addLeadNote, getAttributedLead } from '@/lib/arp/leads-adapter';
import type { LeadStatus } from '@/lib/arp/types';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const caller = await resolveARPCaller(request);
    const { id } = await context.params;

    const lead = await getLead(caller.businessId, id);
    if (!lead) {
      return NextResponse.json({ error: 'Lead not found.' }, { status: 404 });
    }

    return NextResponse.json(getAttributedLead(lead));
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

    if (body.action === 'add_note') {
      if (!body.text || !body.text.trim()) {
        return NextResponse.json({ error: 'Note text is required.' }, { status: 400 });
      }
      const updated = await addLeadNote(
        caller.businessId,
        id,
        caller.userId || 'system',
        caller.user?.fullName || 'Staff Member',
        body.text.trim()
      );
      return NextResponse.json(getAttributedLead(updated));
    }

    if (body.status) {
      const validStatuses: LeadStatus[] = ['new', 'contacted', 'quoted', 'won', 'lost'];
      if (!validStatuses.includes(body.status)) {
        return NextResponse.json({ error: `Invalid status: ${body.status}` }, { status: 400 });
      }
      const updated = await updateLeadStatus(caller.businessId, id, body.status);
      return NextResponse.json(getAttributedLead(updated));
    }

    return NextResponse.json({ error: 'No valid action provided.' }, { status: 400 });
  } catch (err: unknown) {
    const errorObj = err as { status?: number; message?: string };
    const status = errorObj.status || 500;
    return NextResponse.json({ error: errorObj.message || 'Internal server error' }, { status });
  }
}
