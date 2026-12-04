import { NextResponse, type NextRequest } from 'next/server';
import { resolveOpsContext, type OpsContext } from './access';
import { invalid, opsErrorResponse } from './errors';

type Params = Record<string, string>;

/**
 * Every signed-in operations route: resolves the caller's business (never
 * from the body), runs the handler, and turns refusals into clean JSON.
 */
export function opsRoute<P extends Params = Params>(
  handler: (req: NextRequest, ctx: OpsContext, params: P) => Promise<unknown>,
  okStatus = 200,
) {
  return async (req: NextRequest, context: { params: Promise<P> }) => {
    try {
      const ctx = await resolveOpsContext(req);
      const result = await handler(req, ctx, await context.params);
      return NextResponse.json(result ?? { ok: true }, { status: okStatus });
    } catch (err) {
      return opsErrorResponse(err);
    }
  };
}

/** The same, for routes that authenticate some other way (public links, Jarvis key, cron). */
export function publicRoute<P extends Params = Params>(handler: (req: NextRequest, params: P) => Promise<unknown | Response>, okStatus = 200) {
  return async (req: NextRequest, context: { params: Promise<P> }) => {
    try {
      const result = await handler(req, await context.params);
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true }, { status: okStatus });
    } catch (err) {
      return opsErrorResponse(err);
    }
  };
}

export async function jsonBody(req: NextRequest): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch { /* below */ }
  throw invalid('Send a JSON object.');
}

/** Query string to an object, with the named keys turned into numbers / booleans. */
export function queryOf(req: NextRequest, numbers: string[] = [], booleans: string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of req.nextUrl.searchParams) {
    if (k === 'businessId' || v === '') continue;
    out[k] = numbers.includes(k) ? Number(v) : booleans.includes(k) ? v === 'true' : v;
  }
  return out;
}
