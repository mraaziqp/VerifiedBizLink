import { opsRoute, jsonBody } from '@/lib/ops/route';
import { getQuote, letterhead, updateDraft } from '@/lib/ops/quotes';

export const dynamic = 'force-dynamic';

/** GET — ?document=1 adds the business letterhead, for printing. */
export const GET = opsRoute<{ id: string }>(async (req, ctx, { id }) => {
  const quote = await getQuote(ctx, id);
  return req.nextUrl.searchParams.get('document') ? { quote, business: await letterhead(ctx.businessId) } : { quote };
});

/** PATCH — edits a draft only. */
export const PATCH = opsRoute<{ id: string }>(async (req, ctx, { id }) => ({ quote: await updateDraft(ctx, id, await jsonBody(req)) }));
