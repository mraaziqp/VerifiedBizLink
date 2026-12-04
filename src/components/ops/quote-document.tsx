import { rand } from './client';

export interface QuoteDocData {
  number: string;
  status: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  currency: string;
  vatRegistered: boolean;
  vatRatePercent: number;
  subtotalCents: number;
  discountCents: number;
  vatCents: number;
  totalCents: number;
  validUntil: string;
  notes: string | null;
  terms: string | null;
  createdAt: string;
  items?: Array<{ position: number; description: string; quantity: number; unitPriceCents: number; discountPercent: number; lineTotalCents: number }>;
}

export interface QuoteDocBusiness {
  name: string;
  logoUrl?: string | null;
  phone?: string | null;
  address?: string | null;
  website?: string | null;
  regNumber?: string | null;
  vatNumber?: string | null;
}

/**
 * The quote as a document: what the customer sees and what prints to PDF
 * (the browser's Print → Save as PDF). Only "Tax invoice"-free wording: a
 * quote is not an invoice, and VAT shows only for a VAT-registered business.
 */
export function QuoteDocument({ quote, business }: { quote: QuoteDocData; business: QuoteDocBusiness }) {
  const hasDiscount = quote.items?.some((i) => i.discountPercent > 0);
  return (
    <article className="bg-white text-slate-900 rounded-2xl border border-slate-200 p-6 sm:p-10 print:border-0 print:p-0 print:rounded-none">
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-slate-200 pb-6">
        <div className="flex items-start gap-4">
          {business.logoUrl ? (
            <img src={business.logoUrl} alt="" className="h-14 w-14 rounded-lg object-cover" />
          ) : null}
          <div>
            <h1 className="text-xl font-bold">{business.name}</h1>
            <div className="text-sm text-slate-600 space-y-0.5 mt-1">
              {business.address ? <p>{business.address}</p> : null}
              {business.phone ? <p>{business.phone}</p> : null}
              {business.website ? <p>{business.website.replace(/^https?:\/\//, '')}</p> : null}
              {business.regNumber ? <p>Reg. no. {business.regNumber}</p> : null}
              {quote.vatRegistered && business.vatNumber ? <p>VAT no. {business.vatNumber}</p> : null}
            </div>
          </div>
        </div>
        <div className="text-right">
          <p className="text-xs uppercase tracking-widest text-slate-500">Quotation</p>
          <p className="text-2xl font-bold">{quote.number}</p>
          <p className="text-sm text-slate-600 mt-1">Date: {quote.createdAt.slice(0, 10)}</p>
          <p className="text-sm text-slate-600">Valid until: {quote.validUntil}</p>
        </div>
      </header>

      <section className="py-6">
        <p className="text-xs uppercase tracking-widest text-slate-500 mb-1">Prepared for</p>
        <p className="font-semibold">{quote.customerName}</p>
        {quote.customerEmail ? <p className="text-sm text-slate-600">{quote.customerEmail}</p> : null}
        {quote.customerPhone ? <p className="text-sm text-slate-600">{quote.customerPhone}</p> : null}
      </section>

      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-300 text-left text-slate-500">
            <th className="py-2 pr-2 font-medium">Description</th>
            <th className="py-2 px-2 font-medium text-right">Qty</th>
            <th className="py-2 px-2 font-medium text-right">Unit price</th>
            {hasDiscount ? <th className="py-2 px-2 font-medium text-right">Discount</th> : null}
            <th className="py-2 pl-2 font-medium text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {(quote.items ?? []).map((i) => (
            <tr key={i.position} className="border-b border-slate-100 align-top">
              <td className="py-2 pr-2">{i.description}</td>
              <td className="py-2 px-2 text-right tabular-nums">{i.quantity}</td>
              <td className="py-2 px-2 text-right tabular-nums">{rand(i.unitPriceCents, quote.currency)}</td>
              {hasDiscount ? <td className="py-2 px-2 text-right tabular-nums">{i.discountPercent ? `${i.discountPercent}%` : ''}</td> : null}
              <td className="py-2 pl-2 text-right tabular-nums">{rand(i.lineTotalCents, quote.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="flex justify-end mt-4">
        <dl className="w-full max-w-xs text-sm space-y-1">
          <div className="flex justify-between"><dt className="text-slate-600">Subtotal</dt><dd className="tabular-nums">{rand(quote.subtotalCents, quote.currency)}</dd></div>
          {quote.discountCents ? <div className="flex justify-between"><dt className="text-slate-600">Discount</dt><dd className="tabular-nums">−{rand(quote.discountCents, quote.currency)}</dd></div> : null}
          {quote.vatRegistered ? <div className="flex justify-between"><dt className="text-slate-600">VAT ({quote.vatRatePercent}%)</dt><dd className="tabular-nums">{rand(quote.vatCents, quote.currency)}</dd></div> : null}
          <div className="flex justify-between border-t border-slate-300 pt-2 text-base font-bold"><dt>Total{quote.vatRegistered ? ' (incl. VAT)' : ''}</dt><dd className="tabular-nums">{rand(quote.totalCents, quote.currency)}</dd></div>
        </dl>
      </div>

      {quote.notes ? <section className="mt-8"><p className="text-xs uppercase tracking-widest text-slate-500 mb-1">Notes</p><p className="text-sm whitespace-pre-wrap">{quote.notes}</p></section> : null}
      {quote.terms ? <section className="mt-6"><p className="text-xs uppercase tracking-widest text-slate-500 mb-1">Terms</p><p className="text-sm whitespace-pre-wrap text-slate-700">{quote.terms}</p></section> : null}
      {!quote.vatRegistered ? <p className="mt-8 text-xs text-slate-500">{business.name} is not registered for VAT; no VAT is charged.</p> : null}
    </article>
  );
}
