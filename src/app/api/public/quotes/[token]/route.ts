import { publicRoute, jsonBody } from '@/lib/ops/route';
import { decideByToken, viewQuoteByToken } from '@/lib/ops/quotes';
import { guardPublic, tellBusiness } from '@/lib/ops/public';
import { OpsError } from '@/lib/ops/errors';
import db from '@/lib/db';

export const dynamic = 'force-dynamic';

/** GET — the customer's view of their quote (marks it viewed). */
export const GET = publicRoute<{ token: string }>(async (req, { token }) => {
  await guardPublic(req, 'quote-view', undefined, 60, 900);
  const view = await viewQuoteByToken(token);
  if (!view) throw new OpsError(404, 'NOT_FOUND', 'This quote link is not valid any more.');
  return view;
});

/** POST { decision: accepted|declined, name, note? } — the customer's answer. */
export const POST = publicRoute<{ token: string }>(async (req, { token }) => {
  const body = await jsonBody(req);
  await guardPublic(req, 'quote-decide', body, 10, 900);
  const quote = await decideByToken(token, body);
  const [row] = await db`SELECT business_id FROM ops_quotes WHERE id = ${quote.id}`;
  if (row) await tellBusiness(String(row.business_id), `Quote ${quote.number} ${quote.status} by ${quote.customerName}`, quote.decisionNote ?? '', `ops.quote.${quote.status}`, quote.id);
  return { status: quote.status, number: quote.number };
});
