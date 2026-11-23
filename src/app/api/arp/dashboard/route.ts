import { NextRequest, NextResponse } from 'next/server';
import { resolveARPCaller } from '@/lib/arp/auth';
import { getEcosystemDashboardOverview } from '@/lib/arp/dashboard';
import { withAttribution } from '@/lib/arp/provenance';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const caller = await resolveARPCaller(request);
    const overview = await getEcosystemDashboardOverview(caller.businessId);

    return NextResponse.json(
      withAttribution('pos', {
        businessId: caller.businessId,
        overview,
      })
    );
  } catch (err: unknown) {
    const errorObj = err as { status?: number; message?: string };
    const status = errorObj.status || 500;
    return NextResponse.json({ error: errorObj.message || 'Internal server error' }, { status });
  }
}
