import { z } from 'zod';
import db, { withTransaction, type Sql } from '@/lib/db';
import { assertCan, type OpsContext } from './access';
import { audit } from './audit';
import { conflict, invalid, notFound, OpsError } from './errors';
import { addActivity, advanceLeadTo } from './leads';
import { appOrigin, emailHtml, hashPublicToken, newPublicToken, rand, trySend } from './notify';
import { getSettings } from './settings';
import { addDays, localDate } from './time';

export const QUOTE_STATUSES = ['draft', 'sent', 'viewed', 'accepted', 'declined', 'expired', 'superseded'] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

/* ─── money ─── */

/** Up to 10 000 units at up to R1 000 000 each keeps every product far inside 2^53. */
const MAX_QTY_MILLI = 10_000_000;
const MAX_UNIT_CENTS = 100_000_000;

export interface PricedLine { description: string; quantityMilli: number; unitPriceCents: number; discountBps: number; serviceId: string | null }
export interface Totals { lines: Array<PricedLine & { lineTotalCents: number }>; subtotalCents: number; discountCents: number; vatCents: number; totalCents: number }

/**
 * Integer-cent arithmetic, rounded half away from zero per line, so the
 * quote, its PDF and an accountant's spreadsheet always agree. VAT applies to
 * the discounted subtotal and only if the business is VAT registered.
 */
export function computeTotals(lines: PricedLine[], vat: { registered: boolean; rateBps: number }): Totals {
  let subtotal = 0;
  let discount = 0;
  const out = lines.map((l) => {
    const gross = Math.round((l.quantityMilli * l.unitPriceCents) / 1000);
    const lineDiscount = Math.round((gross * l.discountBps) / 10000);
    subtotal += gross;
    discount += lineDiscount;
    return { ...l, lineTotalCents: gross - lineDiscount };
  });
  const net = subtotal - discount;
  const vatCents = vat.registered ? Math.round((net * vat.rateBps) / 10000) : 0;
  return { lines: out, subtotalCents: subtotal, discountCents: discount, vatCents, totalCents: net + vatCents };
}

/* ─── input ─── */

const lineSchema = z.object({
  serviceId: z.string().uuid().optional().nullable(),
  description: z.string().trim().min(1).max(300).optional(),
  quantity: z.number().positive().max(MAX_QTY_MILLI / 1000).default(1),
  unitPriceCents: z.number().int().min(0).max(MAX_UNIT_CENTS).optional(),
  discountPercent: z.number().min(0).max(100).default(0),
}).strict();

export const quoteCreateSchema = z.object({
  leadId: z.string().uuid().optional().nullable(),
  customerName: z.string().trim().min(1).max(160).optional(),
  customerEmail: z.string().trim().toLowerCase().email().max(200).optional().nullable(),
  customerPhone: z.string().trim().max(20).optional().nullable(),
  items: z.array(lineSchema).min(1).max(100),
  validDays: z.number().int().min(1).max(365).optional(),
  notes: z.string().trim().max(4000).optional().nullable(),
  terms: z.string().trim().max(4000).optional().nullable(),
}).strict();

export const quotePatchSchema = quoteCreateSchema.omit({ leadId: true }).partial().strict();

export type LineInput = z.infer<typeof lineSchema>;

/**
 * Where each price came from. A line priced from the service catalogue is a
 * known price; anything else is a price someone chose. The quote never makes
 * one up: a line with no catalogue price and no price given is refused.
 */
export interface PricingReview { customPriceLines: number[]; discountedLines: number[] }

export async function priceLines(businessId: string, items: LineInput[]): Promise<{ lines: PricedLine[]; review: PricingReview }> {
  const ids = [...new Set(items.map((i) => i.serviceId).filter(Boolean))] as string[];
  const services = ids.length
    ? await db`SELECT id, name, price_cents FROM ops_services WHERE business_id = ${businessId} AND id = ANY(${ids}::uuid[])`
    : [];
  const byId = new Map(services.map((s) => [String(s.id), s]));
  const review: PricingReview = { customPriceLines: [], discountedLines: [] };
  const lines = items.map((item, index) => {
    const service = item.serviceId ? byId.get(item.serviceId) : undefined;
    if (item.serviceId && !service) throw invalid(`Line ${index + 1}: that service does not belong to this business.`);
    const catalogPrice = service?.price_cents == null ? null : Number(service.price_cents);
    const unit = item.unitPriceCents ?? catalogPrice;
    if (unit == null) throw invalid(`Line ${index + 1}: no price. Give a unit price, or choose a service that has one.`);
    const description = item.description ?? (service ? String(service.name) : '');
    if (!description) throw invalid(`Line ${index + 1}: a description is needed.`);
    if (catalogPrice == null || unit !== catalogPrice) review.customPriceLines.push(index + 1);
    const discountBps = Math.round(item.discountPercent * 100);
    if (discountBps > 0) review.discountedLines.push(index + 1);
    return { description, quantityMilli: Math.round(item.quantity * 1000), unitPriceCents: unit, discountBps, serviceId: service ? String(service.id) : null };
  });
  return { lines, review };
}

/* ─── reading ─── */

export interface QuoteItem { position: number; serviceId: string | null; description: string; quantity: number; unitPriceCents: number; discountPercent: number; lineTotalCents: number }
export interface Quote {
  id: string; leadId: string | null; number: string; quoteNumber: string; revision: number; previousQuoteId: string | null;
  customerName: string; customerEmail: string | null; customerPhone: string | null; status: QuoteStatus; currency: string;
  vatRegistered: boolean; vatRatePercent: number; subtotalCents: number; discountCents: number; vatCents: number; totalCents: number;
  validUntil: string; notes: string | null; terms: string | null; sentAt: string | null; viewedAt: string | null; decidedAt: string | null;
  decisionNote: string | null; decidedBy: string | null; createdAt: string; updatedAt: string; items?: QuoteItem[];
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
/** A DATE column: drivers parse it as local midnight, so read the local parts (toISOString would shift it a day east of UTC). */
const dateOnly = (v: unknown) =>
  v instanceof Date
    ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
    : String(v).slice(0, 10);

export const toQuote = (r: Record<string, unknown>): Quote => ({
  id: String(r.id),
  leadId: r.lead_id ? String(r.lead_id) : null,
  number: Number(r.revision) > 1 ? `${r.quote_number} rev ${r.revision}` : String(r.quote_number),
  quoteNumber: String(r.quote_number),
  revision: Number(r.revision),
  previousQuoteId: r.previous_quote_id ? String(r.previous_quote_id) : null,
  customerName: String(r.customer_name),
  customerEmail: (r.customer_email as string) || null,
  customerPhone: (r.customer_phone as string) || null,
  status: r.status as QuoteStatus,
  currency: String(r.currency),
  vatRegistered: Boolean(r.vat_registered),
  vatRatePercent: Number(r.vat_rate_bps) / 100,
  subtotalCents: Number(r.subtotal_cents),
  discountCents: Number(r.discount_cents),
  vatCents: Number(r.vat_cents),
  totalCents: Number(r.total_cents),
  validUntil: dateOnly(r.valid_until),
  notes: (r.notes as string) || null,
  terms: (r.terms as string) || null,
  sentAt: iso(r.sent_at),
  viewedAt: iso(r.viewed_at),
  decidedAt: iso(r.decided_at),
  decisionNote: (r.decision_note as string) || null,
  decidedBy: (r.decided_by as string) || null,
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
});

async function itemsOf(quoteId: string, sql: Sql = db): Promise<QuoteItem[]> {
  const rows = await sql`SELECT * FROM ops_quote_items WHERE quote_id = ${quoteId} ORDER BY position`;
  return rows.map((i) => ({
    position: Number(i.position), serviceId: i.service_id ? String(i.service_id) : null, description: String(i.description),
    quantity: Number(i.quantity_milli) / 1000, unitPriceCents: Number(i.unit_price_cents), discountPercent: Number(i.discount_bps) / 100,
    lineTotalCents: Number(i.line_total_cents),
  }));
}

export async function getQuote(ctx: OpsContext, id: string): Promise<Quote> {
  assertCan(ctx, 'read');
  const [row] = await db`SELECT * FROM ops_quotes WHERE business_id = ${ctx.businessId} AND id = ${id}`;
  if (!row) throw notFound('Quote');
  return { ...toQuote(row), items: await itemsOf(id) };
}

export const quoteListSchema = z.object({
  status: z.enum(QUOTE_STATUSES).optional(),
  leadId: z.string().uuid().optional(),
  query: z.string().trim().max(100).optional(),
  limit: z.number().int().min(1).max(200).default(50),
}).strict();

export async function listQuotes(ctx: OpsContext, input: unknown = {}): Promise<Quote[]> {
  assertCan(ctx, 'read');
  const f = quoteListSchema.parse(input);
  const like = f.query ? `%${f.query.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const rows = await db`
    SELECT * FROM ops_quotes
    WHERE business_id = ${ctx.businessId}
      AND (${f.status ?? null}::text IS NULL OR status = ${f.status ?? null})
      AND (${f.leadId ?? null}::uuid IS NULL OR lead_id = ${f.leadId ?? null})
      AND (${like}::text IS NULL OR customer_name ILIKE ${like} OR quote_number ILIKE ${like})
    ORDER BY created_at DESC LIMIT ${f.limit}
  `;
  return rows.map(toQuote);
}

/* ─── writing ─── */

async function writeItems(ctx: OpsContext, quoteId: string, totals: Totals, tx: Sql) {
  await tx`DELETE FROM ops_quote_items WHERE quote_id = ${quoteId}`;
  let position = 1;
  for (const l of totals.lines) {
    await tx`
      INSERT INTO ops_quote_items (quote_id, business_id, position, service_id, description, quantity_milli, unit_price_cents, discount_bps, line_total_cents)
      VALUES (${quoteId}, ${ctx.businessId}, ${position++}, ${l.serviceId}, ${l.description}, ${l.quantityMilli}, ${l.unitPriceCents}, ${l.discountBps}, ${l.lineTotalCents})
    `;
  }
}

/** A new draft. Customer details default to the lead's. Nothing is sent. */
export async function createQuote(ctx: OpsContext, input: unknown): Promise<Quote> {
  assertCan(ctx, 'quotes.write');
  const q = quoteCreateSchema.parse(input);
  const settings = await getSettings(ctx.businessId);
  const { lines, review } = await priceLines(ctx.businessId, q.items);
  const totals = computeTotals(lines, { registered: settings.vatRegistered, rateBps: settings.vatRateBps });

  return withTransaction(async (tx) => {
    let customer = { name: q.customerName, email: q.customerEmail ?? null, phone: q.customerPhone ?? null };
    if (q.leadId) {
      const [lead] = await tx`SELECT customer_name, customer_email, customer_phone FROM ops_leads WHERE business_id = ${ctx.businessId} AND id = ${q.leadId}`;
      if (!lead) throw notFound('Lead');
      customer = {
        name: q.customerName ?? String(lead.customer_name),
        email: q.customerEmail ?? (lead.customer_email as string) ?? null,
        phone: q.customerPhone ?? (lead.customer_phone as string) ?? null,
      };
    }
    if (!customer.name) throw invalid('customerName is needed (or a leadId to take it from).');

    // Numbering: the settings row is the counter, locked for the transaction.
    const [counter] = await tx`
      UPDATE ops_settings SET next_quote_number = next_quote_number + 1 WHERE business_id = ${ctx.businessId}
      RETURNING next_quote_number - 1 AS n, quote_prefix
    `;
    const number = `${counter.quote_prefix}-${String(counter.n).padStart(4, '0')}`;
    const validUntil = addDays(localDate(new Date(), settings.timezone), q.validDays ?? settings.quoteValidDays);

    const [row] = await tx`
      INSERT INTO ops_quotes (business_id, lead_id, quote_number, customer_name, customer_email, customer_phone, currency,
        vat_registered, vat_rate_bps, subtotal_cents, discount_cents, vat_cents, total_cents, valid_until, notes, terms, created_by_user_id)
      VALUES (${ctx.businessId}, ${q.leadId ?? null}, ${number}, ${customer.name}, ${customer.email}, ${customer.phone}, ${settings.currency},
        ${settings.vatRegistered}, ${settings.vatRateBps}, ${totals.subtotalCents}, ${totals.discountCents}, ${totals.vatCents}, ${totals.totalCents},
        ${validUntil}, ${q.notes ?? null}, ${q.terms ?? settings.quoteTerms ?? null}, ${ctx.actor.type === 'user' ? ctx.actor.userId : null})
      RETURNING *
    `;
    await writeItems(ctx, String(row.id), totals, tx);
    if (q.leadId) await addActivity(ctx, q.leadId, 'quote_created', null, { quoteId: String(row.id), number, totalCents: totals.totalCents }, tx);
    await audit(ctx, 'quote.create', 'quote', String(row.id), { number, totalCents: totals.totalCents, pricing: review }, tx);
    return { ...toQuote(row), items: await itemsOf(String(row.id), tx) };
  });
}

/** Edits a draft. Anything already sent is changed by revising it instead, so the customer's copy never changes under them. */
export async function updateDraft(ctx: OpsContext, id: string, input: unknown): Promise<Quote> {
  assertCan(ctx, 'quotes.write');
  const patch = quotePatchSchema.parse(input);
  const settings = await getSettings(ctx.businessId);
  const priced = patch.items ? await priceLines(ctx.businessId, patch.items) : null;

  return withTransaction(async (tx) => {
    const [row] = await tx`SELECT * FROM ops_quotes WHERE business_id = ${ctx.businessId} AND id = ${id} FOR UPDATE`;
    if (!row) throw notFound('Quote');
    if (row.status !== 'draft') throw conflict('NOT_DRAFT', 'Only a draft can be edited. Revise a sent quote to change it.');
    const current = toQuote(row);
    let totals: Pick<Totals, 'subtotalCents' | 'discountCents' | 'vatCents' | 'totalCents'> = current;
    if (priced) {
      const t = computeTotals(priced.lines, { registered: current.vatRegistered, rateBps: Math.round(current.vatRatePercent * 100) });
      await writeItems(ctx, id, t, tx);
      totals = t;
    }
    const validUntil = patch.validDays ? addDays(localDate(new Date(), settings.timezone), patch.validDays) : current.validUntil;
    const [updated] = await tx`
      UPDATE ops_quotes SET customer_name = ${patch.customerName ?? current.customerName},
        customer_email = ${patch.customerEmail !== undefined ? patch.customerEmail : current.customerEmail},
        customer_phone = ${patch.customerPhone !== undefined ? patch.customerPhone : current.customerPhone},
        notes = ${patch.notes !== undefined ? patch.notes : current.notes}, terms = ${patch.terms !== undefined ? patch.terms : current.terms},
        valid_until = ${validUntil}, subtotal_cents = ${totals.subtotalCents}, discount_cents = ${totals.discountCents},
        vat_cents = ${totals.vatCents}, total_cents = ${totals.totalCents}, updated_at = NOW()
      WHERE id = ${id} RETURNING *
    `;
    await audit(ctx, 'quote.edit', 'quote', id, { fields: Object.keys(patch), totalCents: totals.totalCents, pricing: priced?.review ?? null }, tx);
    return { ...toQuote(updated), items: await itemsOf(id, tx) };
  });
}

/**
 * A new revision of a sent, viewed, declined or expired quote: a draft with
 * the same number and revision + 1, the old one marked superseded. Its items
 * are copied unless new ones are given; VAT is taken from today's settings.
 */
export async function reviseQuote(ctx: OpsContext, id: string, input: unknown = {}): Promise<Quote> {
  assertCan(ctx, 'quotes.write');
  const patch = quotePatchSchema.parse(input);
  const settings = await getSettings(ctx.businessId);
  const priced = patch.items ? await priceLines(ctx.businessId, patch.items) : null;

  return withTransaction(async (tx) => {
    const [row] = await tx`SELECT * FROM ops_quotes WHERE business_id = ${ctx.businessId} AND id = ${id} FOR UPDATE`;
    if (!row) throw notFound('Quote');
    const old = toQuote(row);
    if (!['sent', 'viewed', 'declined', 'expired'].includes(old.status)) {
      throw conflict('CANNOT_REVISE', old.status === 'draft' ? 'This is still a draft: edit it instead.' : `A quote that is ${old.status} cannot be revised.`);
    }
    const [latest] = await tx`SELECT MAX(revision)::int AS r FROM ops_quotes WHERE business_id = ${ctx.businessId} AND quote_number = ${old.quoteNumber}`;
    const lines: PricedLine[] = priced?.lines ?? (await itemsOf(id, tx)).map((i) => ({
      description: i.description, quantityMilli: Math.round(i.quantity * 1000), unitPriceCents: i.unitPriceCents,
      discountBps: Math.round(i.discountPercent * 100), serviceId: i.serviceId,
    }));
    const totals = computeTotals(lines, { registered: settings.vatRegistered, rateBps: settings.vatRateBps });
    const validUntil = addDays(localDate(new Date(), settings.timezone), patch.validDays ?? settings.quoteValidDays);
    const [created] = await tx`
      INSERT INTO ops_quotes (business_id, lead_id, quote_number, revision, previous_quote_id, customer_name, customer_email, customer_phone,
        currency, vat_registered, vat_rate_bps, subtotal_cents, discount_cents, vat_cents, total_cents, valid_until, notes, terms, created_by_user_id)
      VALUES (${ctx.businessId}, ${old.leadId}, ${old.quoteNumber}, ${Number(latest.r) + 1}, ${id},
        ${patch.customerName ?? old.customerName}, ${patch.customerEmail !== undefined ? patch.customerEmail : old.customerEmail},
        ${patch.customerPhone !== undefined ? patch.customerPhone : old.customerPhone}, ${old.currency}, ${settings.vatRegistered}, ${settings.vatRateBps},
        ${totals.subtotalCents}, ${totals.discountCents}, ${totals.vatCents}, ${totals.totalCents}, ${validUntil},
        ${patch.notes !== undefined ? patch.notes : old.notes}, ${patch.terms !== undefined ? patch.terms : old.terms},
        ${ctx.actor.type === 'user' ? ctx.actor.userId : null})
      RETURNING *
    `;
    await writeItems(ctx, String(created.id), totals, tx);
    await tx`UPDATE ops_quotes SET status = 'superseded', public_token_hash = NULL, updated_at = NOW() WHERE id = ${id}`;
    if (old.leadId) await addActivity(ctx, old.leadId, 'quote_revised', null, { from: id, to: String(created.id), number: old.quoteNumber, revision: Number(created.revision) }, tx);
    await audit(ctx, 'quote.revise', 'quote', String(created.id), { previous: id, revision: Number(created.revision), totalCents: totals.totalCents, pricing: priced?.review ?? null }, tx);
    return { ...toQuote(created), items: await itemsOf(String(created.id), tx) };
  });
}

export const sendSchema = z.object({ message: z.string().trim().max(2000).optional() }).strict();

/**
 * Sends (or re-sends) a quote to the customer: a fresh private link by email.
 * The quote is marked sent first; if the email then fails the result says so
 * and gives the link, which the business can share another way (WhatsApp).
 */
export async function sendQuote(ctx: OpsContext, id: string, input: unknown = {}) {
  assertCan(ctx, 'quotes.send');
  const { message } = sendSchema.parse(input);
  const { token, hash } = newPublicToken();
  const quote = await withTransaction(async (tx) => {
    const [row] = await tx`SELECT * FROM ops_quotes WHERE business_id = ${ctx.businessId} AND id = ${id} FOR UPDATE`;
    if (!row) throw notFound('Quote');
    const q = toQuote(row);
    if (!['draft', 'sent', 'viewed'].includes(q.status)) throw conflict('CANNOT_SEND', `A quote that is ${q.status} cannot be sent.`);
    const [{ n }] = await tx`SELECT COUNT(*)::int AS n FROM ops_quote_items WHERE quote_id = ${id}`;
    if (!Number(n)) throw conflict('EMPTY_QUOTE', 'Add at least one line before sending.');
    const today = localDate(new Date(), (await getSettings(ctx.businessId)).timezone);
    if (q.validUntil < today) throw conflict('QUOTE_PAST_VALIDITY', 'This quote’s validity date has passed. Revise it to send a current one.');
    const [updated] = await tx`
      UPDATE ops_quotes SET status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END, public_token_hash = ${hash},
        sent_at = NOW(), updated_at = NOW()
      WHERE id = ${id} RETURNING *
    `;
    if (q.leadId) {
      await advanceLeadTo(ctx, q.leadId, 'quoted', { quoteId: id }, tx);
      await addActivity(ctx, q.leadId, 'quote_sent', null, { quoteId: id, number: q.number, to: q.customerEmail }, tx);
    }
    await audit(ctx, q.status === 'draft' ? 'quote.send' : 'quote.resend', 'quote', id, { to: q.customerEmail }, tx);
    return toQuote(updated);
  });

  const link = `${appOrigin()}/q/${token}`;
  const email = await trySend(quote.customerEmail, `Quote ${quote.number} from ${ctx.businessName}`, emailHtml({
    businessName: ctx.businessName,
    heading: `Your quote ${quote.number}`,
    paragraphs: [
      `Hi ${quote.customerName},`,
      ...(message ? [message] : []),
      `${ctx.businessName} has sent you a quote for ${rand(quote.totalCents, quote.currency)}${quote.vatRegistered ? ' (VAT included)' : ''}, valid until ${quote.validUntil}.`,
      'You can view it, download it and accept or decline it online.',
    ],
    button: { label: 'View your quote', href: link },
  }));
  return { quote, link, emailed: email.sent, emailError: email.error };
}

export const decisionSchema = z.object({
  decision: z.enum(['accepted', 'declined']),
  note: z.string().trim().max(1000).optional(),
}).strict();

async function applyDecision(ctx: OpsContext, row: Record<string, unknown>, decision: 'accepted' | 'declined', note: string | undefined, decidedBy: string, tx: Sql) {
  const q = toQuote(row);
  if (!['sent', 'viewed'].includes(q.status)) throw conflict('CANNOT_DECIDE', `This quote is ${q.status}; only a sent quote can be accepted or declined.`);
  const tz = (await getSettings(ctx.businessId)).timezone;
  if (decision === 'accepted' && q.validUntil < localDate(new Date(), tz)) throw conflict('QUOTE_EXPIRED', 'This quote has expired.');
  const [updated] = await tx`
    UPDATE ops_quotes SET status = ${decision}, decided_at = NOW(), decision_note = ${note ?? null}, decided_by = ${decidedBy}, updated_at = NOW()
    WHERE id = ${q.id} RETURNING *
  `;
  if (q.leadId) {
    await addActivity(ctx, q.leadId, `quote_${decision}`, note ?? null, { quoteId: q.id, number: q.number, by: decidedBy }, tx);
    if (decision === 'accepted') await advanceLeadTo(ctx, q.leadId, 'won', { quoteId: q.id }, tx);
  }
  await audit(ctx, `quote.${decision}`, 'quote', q.id, { by: decidedBy, note: note ?? null }, tx);
  return toQuote(updated);
}

/** Records the customer's answer given to the business (phone, in person). */
export async function recordDecision(ctx: OpsContext, id: string, input: unknown): Promise<Quote> {
  assertCan(ctx, 'quotes.decide');
  const d = decisionSchema.parse(input);
  return withTransaction(async (tx) => {
    const [row] = await tx`SELECT * FROM ops_quotes WHERE business_id = ${ctx.businessId} AND id = ${id} FOR UPDATE`;
    if (!row) throw notFound('Quote');
    return applyDecision(ctx, row, d.decision, d.note, `${ctx.actor.label} (recorded)`, tx);
  });
}

/* ─── the customer's link ─── */

async function quoteByToken(token: string, tx: Sql = db) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [row] = await tx`SELECT * FROM ops_quotes WHERE public_token_hash = ${hashPublicToken(token)} FOR UPDATE`;
  return row ?? null;
}

/** What the customer sees. The first open marks the quote viewed; a quote past its date shows as expired. */
export async function viewQuoteByToken(token: string) {
  const result = await withTransaction(async (tx) => {
    const row = await quoteByToken(token, tx);
    if (!row) return null;
    const businessId = String(row.business_id);
    const settings = await getSettings(businessId);
    const ctx: OpsContext = { businessId, businessName: '', role: 'customer', actor: { type: 'customer', userId: null, label: String(row.customer_name) } };
    let current = row;
    const q = toQuote(row);
    if (['sent', 'viewed'].includes(q.status) && q.validUntil < localDate(new Date(), settings.timezone)) {
      [current] = await tx`UPDATE ops_quotes SET status = 'expired', updated_at = NOW() WHERE id = ${q.id} RETURNING *`;
      await audit(ctx, 'quote.expire', 'quote', q.id, null, tx);
    } else if (q.status === 'sent') {
      [current] = await tx`UPDATE ops_quotes SET status = 'viewed', viewed_at = NOW(), updated_at = NOW() WHERE id = ${q.id} RETURNING *`;
      if (q.leadId) await addActivity(ctx, q.leadId, 'quote_viewed', null, { quoteId: q.id }, tx);
      await audit(ctx, 'quote.view', 'quote', q.id, null, tx);
    }
    return { row: current, settings, items: await itemsOf(q.id, tx) };
  });
  if (!result) return null;
  const q = toQuote(result.row);
  return {
    quote: { ...q, items: result.items, leadId: undefined, previousQuoteId: undefined, decidedBy: undefined },
    business: await letterhead(String(result.row.business_id)),
  };
}

/** The business details printed at the top of a quote. */
export async function letterhead(businessId: string) {
  const settings = await getSettings(businessId);
  const [biz] = await db`
    SELECT COALESCE(company_name, name) AS name, logo_url, phone, address, website, reg_number FROM businesses WHERE id = ${businessId}
  `;
  return { name: biz?.name ?? '', logoUrl: biz?.logo_url ?? null, phone: biz?.phone ?? null, address: biz?.address ?? null, website: biz?.website ?? null, regNumber: biz?.reg_number ?? null, vatNumber: settings.vatNumber };
}

export async function decideByToken(token: string, input: unknown) {
  const d = decisionSchema.extend({ name: z.string().trim().min(1).max(160) }).parse(input);
  const quote = await withTransaction(async (tx) => {
    const row = await quoteByToken(token, tx);
    if (!row) throw new OpsError(404, 'NOT_FOUND', 'This quote link is not valid any more.');
    const ctx: OpsContext = { businessId: String(row.business_id), businessName: '', role: 'customer', actor: { type: 'customer', userId: null, label: d.name } };
    return applyDecision(ctx, row, d.decision, d.note, `${d.name} (online)`, tx);
  });
  return quote;
}

/* ─── housekeeping ─── */

/** Marks sent/viewed quotes past their validity date (in each business's zone) as expired. */
export async function expireQuotes(): Promise<number> {
  const rows = await db`
    UPDATE ops_quotes q SET status = 'expired', updated_at = NOW()
    FROM ops_settings s
    WHERE s.business_id = q.business_id AND q.status IN ('sent', 'viewed')
      AND q.valid_until < (NOW() AT TIME ZONE s.timezone)::date
    RETURNING q.id, q.business_id
  `;
  for (const r of rows) {
    await db`
      INSERT INTO ops_audit_log (business_id, actor_type, actor_label, action, entity_type, entity_id)
      VALUES (${r.business_id}, 'system', 'Scheduled job', 'quote.expire', 'quote', ${r.id})
    `.catch(() => {});
  }
  return rows.length;
}
