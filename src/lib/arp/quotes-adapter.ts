/**
 * ARP Cloud Solutions — Quotes & Estimates Adapter
 * 
 * Provenance: Derived from Hustle Studio's quotation & 15% VAT PDF engine (InvoicesV2.jsx)
 * and Consolidated Hub's milestone billing (jobs-db.ts).
 * Attribution: "Quotation engine powered by Hustle Studio • Built on ARP Cloud Solutions"
 */

import { randomUUID } from 'crypto';
import db from '@/lib/db';
import type { Quote, QuoteItem, QuoteMilestone, QuoteStatus, CreateQuoteInput, ARPAppId } from './types';
import { recordARPEvent } from './events';
import { withAttribution } from './provenance';

let quotesTableEnsured = false;

export async function ensureQuotesTable(): Promise<void> {
  if (quotesTableEnsured) return;
  await db`
    CREATE TABLE IF NOT EXISTS arp_quotes (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      origin_app_id TEXT NOT NULL DEFAULT 'verifiedbizlink',
      lead_id TEXT,
      quote_number TEXT NOT NULL,
      client JSONB NOT NULL,
      branding JSONB,
      line_items JSONB NOT NULL,
      subtotal_cents INTEGER NOT NULL,
      vat_rate_percent NUMERIC NOT NULL DEFAULT 15.0,
      vat_amount_cents INTEGER NOT NULL,
      total_cents INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'ZAR',
      milestones JSONB NOT NULL DEFAULT '[]'::jsonb,
      notes TEXT,
      terms TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      valid_until TIMESTAMPTZ NOT NULL,
      accepted_at TIMESTAMPTZ,
      converted_to_booking_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_arp_quotes_business ON arp_quotes(business_id);
    CREATE INDEX IF NOT EXISTS idx_arp_quotes_status ON arp_quotes(status);
    CREATE INDEX IF NOT EXISTS idx_arp_quotes_lead ON arp_quotes(lead_id);
    CREATE INDEX IF NOT EXISTS idx_arp_quotes_number ON arp_quotes(quote_number);
  `;
  quotesTableEnsured = true;
}

export function calculateQuoteFinancials(
  items: Array<{ description: string; quantity: number; unitPriceCents: number }>,
  vatRatePercent = 15.0,
  milestonesInput: Array<{ label: string; percent: number }> = []
) {
  const lineItems: QuoteItem[] = items.map((item, index) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const unitPrice = Math.max(0, Math.round(Number(item.unitPriceCents) || 0));
    const lineTotal = Math.round(qty * unitPrice);
    return {
      id: `item-${index + 1}`,
      description: item.description,
      quantity: qty,
      unitPriceCents: unitPrice,
      lineTotalCents: lineTotal,
    };
  });

  const subtotalCents = lineItems.reduce((acc, item) => acc + item.lineTotalCents, 0);
  const vatAmountCents = Math.round(subtotalCents * (vatRatePercent / 100));
  const totalCents = subtotalCents + vatAmountCents;

  const milestones: QuoteMilestone[] = milestonesInput.map((m, index) => {
    const amount = Math.round(totalCents * (m.percent / 100));
    return {
      id: `m-${index + 1}`,
      label: m.label,
      percent: m.percent,
      amountCents: amount,
      paid: false,
    };
  });

  return { lineItems, subtotalCents, vatRatePercent, vatAmountCents, totalCents, milestones };
}

function parseQuoteRow(row: Record<string, unknown>): Quote {
  return {
    id: String(row.id),
    businessId: String(row.business_id),
    originAppId: row.origin_app_id as ARPAppId,
    leadId: row.lead_id ? String(row.lead_id) : undefined,
    quoteNumber: String(row.quote_number),
    client: typeof row.client === 'string' ? JSON.parse(row.client) : (row.client as Quote['client']),
    branding: row.branding ? (typeof row.branding === 'string' ? JSON.parse(row.branding) : (row.branding as Quote['branding'])) : undefined,
    lineItems: typeof row.line_items === 'string' ? JSON.parse(row.line_items) : (row.line_items as Quote['lineItems']),
    subtotalCents: Number(row.subtotal_cents),
    vatRatePercent: Number(row.vat_rate_percent),
    vatAmountCents: Number(row.vat_amount_cents),
    totalCents: Number(row.total_cents),
    currency: String(row.currency || 'ZAR'),
    milestones: typeof row.milestones === 'string' ? JSON.parse(row.milestones) : ((row.milestones as Quote['milestones']) || []),
    notes: row.notes ? String(row.notes) : undefined,
    terms: row.terms ? String(row.terms) : undefined,
    status: row.status as QuoteStatus,
    validUntil: new Date(row.valid_until as string | number | Date).toISOString(),
    acceptedAt: row.accepted_at ? new Date(row.accepted_at as string | number | Date).toISOString() : undefined,
    convertedToBookingId: row.converted_to_booking_id ? String(row.converted_to_booking_id) : undefined,
    createdAt: new Date(row.created_at as string | number | Date).toISOString(),
    updatedAt: new Date(row.updated_at as string | number | Date).toISOString(),
  };
}

export async function createQuote(input: CreateQuoteInput): Promise<Quote> {
  await ensureQuotesTable();

  const id = `quote-${randomUUID().slice(0, 8)}`;
  const now = new Date();
  const validDays = input.validDays || 14;
  const validUntil = new Date(now.getTime() + validDays * 24 * 60 * 60 * 1000).toISOString();
  const quoteNumber = input.quoteNumber || `Q-${Date.now().toString().slice(-6)}`;
  const originAppId = input.originAppId || 'verifiedbizlink';

  const { lineItems, subtotalCents, vatRatePercent, vatAmountCents, totalCents, milestones } =
    calculateQuoteFinancials(input.lineItems, input.vatRatePercent ?? 15.0, input.milestones);

  const clientJson = JSON.stringify(input.client);
  const brandingJson = input.branding ? JSON.stringify(input.branding) : null;
  const lineItemsJson = JSON.stringify(lineItems);
  const milestonesJson = JSON.stringify(milestones);

  await db`
    INSERT INTO arp_quotes (
      id, business_id, origin_app_id, lead_id, quote_number, client, branding,
      line_items, subtotal_cents, vat_rate_percent, vat_amount_cents, total_cents,
      currency, milestones, notes, terms, status, valid_until, created_at, updated_at
    ) VALUES (
      ${id}, ${input.businessId}, ${originAppId}, ${input.leadId || null}, ${quoteNumber},
      ${clientJson}::jsonb, ${brandingJson}::jsonb, ${lineItemsJson}::jsonb,
      ${subtotalCents}, ${vatRatePercent}, ${vatAmountCents}, ${totalCents},
      ${input.currency || 'ZAR'}, ${milestonesJson}::jsonb, ${input.notes || null},
      ${input.terms || null}, 'draft', ${validUntil}, ${now.toISOString()}, ${now.toISOString()}
    )
  `;

  // If created from a lead, mark the lead as quoted
  if (input.leadId) {
    await db`
      UPDATE arp_leads SET status = 'quoted', updated_at = ${now.toISOString()}
      WHERE id = ${input.leadId} AND business_id = ${input.businessId}
    `.catch(() => {});
  }

  await recordARPEvent('quote.created', input.businessId, originAppId, id, {
    quoteNumber,
    clientName: input.client.name,
    totalCents,
  });

  return getQuote(input.businessId, id) as Promise<Quote>;
}

export async function listQuotes(
  businessId: string,
  options: { status?: QuoteStatus; limit?: number } = {}
): Promise<Quote[]> {
  await ensureQuotesTable();

  const limit = options.limit || 50;
  let rows: Record<string, unknown>[];

  if (options.status) {
    rows = await db`
      SELECT * FROM arp_quotes
      WHERE business_id = ${businessId} AND status = ${options.status}
      ORDER BY created_at DESC LIMIT ${limit}
    `;
  } else {
    rows = await db`
      SELECT * FROM arp_quotes
      WHERE business_id = ${businessId}
      ORDER BY created_at DESC LIMIT ${limit}
    `;
  }

  return rows.map(parseQuoteRow);
}

export async function getQuote(businessId: string, quoteId: string): Promise<Quote | null> {
  await ensureQuotesTable();

  const [row] = await db`
    SELECT * FROM arp_quotes
    WHERE business_id = ${businessId} AND id = ${quoteId}
    LIMIT 1
  `;

  return row ? parseQuoteRow(row) : null;
}

export async function updateQuoteStatus(
  businessId: string,
  quoteId: string,
  status: QuoteStatus
): Promise<Quote> {
  await ensureQuotesTable();

  const existing = await getQuote(businessId, quoteId);
  if (!existing) {
    throw new Error(`Quote ${quoteId} not found for business ${businessId}`);
  }

  const now = new Date().toISOString();
  const acceptedAt = status === 'accepted' ? now : (existing.acceptedAt || null);

  await db`
    UPDATE arp_quotes
    SET status = ${status}, accepted_at = ${acceptedAt}, updated_at = ${now}
    WHERE business_id = ${businessId} AND id = ${quoteId}
  `;

  await recordARPEvent(
    status === 'accepted' ? 'quote.accepted' : 'quote.sent',
    businessId,
    existing.originAppId,
    quoteId,
    { oldStatus: existing.status, newStatus: status }
  );

  return getQuote(businessId, quoteId) as Promise<Quote>;
}

export function getAttributedQuote(quote: Quote) {
  return withAttribution('quotes', quote as unknown as Record<string, unknown>);
}
