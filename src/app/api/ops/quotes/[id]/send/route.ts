import { opsRoute, jsonBody } from '@/lib/ops/route';
import { sendQuote } from '@/lib/ops/quotes';
import { idempotent, idempotencyKeyFrom } from '@/lib/ops/idempotency';

export const dynamic = 'force-dynamic';

/** POST { message? } — emails the customer a private link; returns the link too. */
export const POST = opsRoute<{ id: string }>(async (req, ctx, { id }) => {
  const body = await jsonBody(req);
  const { result, replayed } = await idempotent(ctx, idempotencyKeyFrom(req.headers), `quote.send:${id}`, () => sendQuote(ctx, id, body));
  return { ...result, replayed };
});
