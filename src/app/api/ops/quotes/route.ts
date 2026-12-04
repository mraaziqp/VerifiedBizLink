import { opsRoute, jsonBody, queryOf } from '@/lib/ops/route';
import { createQuote, listQuotes } from '@/lib/ops/quotes';
import { idempotent, idempotencyKeyFrom } from '@/lib/ops/idempotency';

export const dynamic = 'force-dynamic';

export const GET = opsRoute(async (req, ctx) => ({ quotes: await listQuotes(ctx, queryOf(req, ['limit'])) }));

/** POST /api/ops/quotes — a new draft. */
export const POST = opsRoute(async (req, ctx) => {
  const body = await jsonBody(req);
  const { result, replayed } = await idempotent(ctx, idempotencyKeyFrom(req.headers), 'quote.create', () => createQuote(ctx, body));
  return { quote: result, replayed };
}, 201);
