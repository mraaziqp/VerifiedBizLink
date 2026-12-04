import { NextRequest, NextResponse } from 'next/server';
import { authoriseJarvis } from '@/lib/jarvis';
import { ensureOpsSchema } from '@/lib/ops/schema';
import { getJarvisRequest, jarvisBusinesses, jarvisToolCatalogue, runJarvisTool } from '@/lib/ops/jarvis-tools';
import { opsErrorResponse } from '@/lib/ops/errors';
import { isUuid } from '@/lib/ops/access';

export const dynamic = 'force-dynamic';

/**
 * GET  /api/jarvis/tools                              the tools, and the businesses that let Jarvis in (and how far)
 * GET  /api/jarvis/tools?businessId=&requestId=       where an approval request stands
 * POST /api/jarvis/tools { tool, businessId, args, idempotencyKey? }
 *      -> { status: 'done', result } | { status: 'needs_approval', requestId, summary, reasons, expiresAt }
 */
export async function GET(request: NextRequest) {
  const auth = authoriseJarvis(request);
  if (auth !== true) return auth;
  try {
    await ensureOpsSchema();
    const businessId = request.nextUrl.searchParams.get('businessId');
    const requestId = request.nextUrl.searchParams.get('requestId');
    if (isUuid(businessId) && isUuid(requestId)) return NextResponse.json({ request: await getJarvisRequest(businessId, requestId) });
    return NextResponse.json({
      levels: {
        observe: 'read only',
        assist: 'read, and prepare: leads, notes, follow-ups, draft quotes priced from the catalogue; anything else waits for the owner’s approval',
        execute: 'as assist, and book or record decisions directly; sending quotes, cancelling, moving bookings, discounts and typed prices still need approval',
      },
      businesses: await jarvisBusinesses(),
      tools: jarvisToolCatalogue(),
    });
  } catch (err) {
    return opsErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  const auth = authoriseJarvis(request);
  if (auth !== true) return auth;
  try {
    const body = (await request.json().catch(() => ({}))) as { tool?: string; businessId?: string; args?: unknown; idempotencyKey?: string };
    const outcome = await runJarvisTool({ ...body, idempotencyKey: body.idempotencyKey ?? request.headers.get('idempotency-key') });
    return NextResponse.json(outcome, { status: outcome.status === 'needs_approval' ? 202 : 200 });
  } catch (err) {
    return opsErrorResponse(err);
  }
}
