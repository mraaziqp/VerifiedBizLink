import { opsRoute, jsonBody } from '@/lib/ops/route';
import { reviseQuote } from '@/lib/ops/quotes';

export const dynamic = 'force-dynamic';

/** POST { items?, ... } — a new draft revision; the old one becomes superseded. */
export const POST = opsRoute<{ id: string }>(async (req, ctx, { id }) => ({ quote: await reviseQuote(ctx, id, await jsonBody(req)) }), 201);
