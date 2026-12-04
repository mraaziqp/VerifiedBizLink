'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Copy, Loader2, Plus, Printer, Send, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { api, previewTotals, rand, when, type Service, type Settings } from './client';
import { Field, NativeSelect, Pill, Empty, useAction } from './bits';
import { QuoteDocument, type QuoteDocBusiness, type QuoteDocData } from './quote-document';

export interface QuoteRow extends QuoteDocData {
  id: string; leadId: string | null; quoteNumber: string; revision: number; sentAt: string | null; viewedAt: string | null;
  decidedAt: string | null; decisionNote: string | null; decidedBy: string | null;
}

export interface QuoteDraftSeed { leadId?: string; customerName?: string; customerEmail?: string | null; customerPhone?: string | null; editId?: string; reviseId?: string; items?: Line[]; notes?: string | null; terms?: string | null }
interface Line { serviceId: string; description: string; quantity: string; unitPrice: string; discountPercent: string }

const STATUSES = ['draft', 'sent', 'viewed', 'accepted', 'declined', 'expired', 'superseded'];

export function QuotesTab({ settings, services, canWrite, seed, onSeedUsed }: {
  settings: Settings; services: Service[]; canWrite: boolean; seed: QuoteDraftSeed | null; onSeedUsed: () => void;
}) {
  const [quotes, setQuotes] = useState<QuoteRow[] | null>(null);
  const [status, setStatus] = useState('');
  const [builder, setBuilder] = useState<QuoteDraftSeed | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const { run } = useAction();

  const load = useCallback(async () => {
    const res = await run(() => api<{ quotes: QuoteRow[] }>(`/api/ops/quotes?limit=200${status ? `&status=${status}` : ''}`));
    if (res) setQuotes(res.quotes);
  }, [status, run]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (seed) { setBuilder(seed); onSeedUsed(); } }, [seed, onSeedUsed]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)} className="w-48">
          <option value="">All quotes</option>
          {STATUSES.map((s) => <option key={s} value={s} className="capitalize">{s}</option>)}
        </NativeSelect>
        <div className="flex-1" />
        {canWrite ? <Button onClick={() => setBuilder({})}><Plus className="h-4 w-4 mr-1" />New quote</Button> : null}
      </div>

      {!quotes ? <div className="py-10 text-center"><Loader2 className="h-5 w-5 animate-spin inline" /></div> : quotes.length === 0 ? (
        <Empty>No quotes yet.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wider text-slate-500">
              <tr><th className="p-3">Number</th><th className="p-3">Customer</th><th className="p-3 text-right">Total</th><th className="p-3">Status</th><th className="p-3">Valid until</th></tr>
            </thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id} onClick={() => setOpenId(q.id)} className="border-t border-slate-100 hover:bg-slate-50 cursor-pointer">
                  <td className="p-3 font-semibold">{q.number}</td>
                  <td className="p-3">{q.customerName}</td>
                  <td className="p-3 text-right tabular-nums">{rand(q.totalCents, q.currency)}</td>
                  <td className="p-3"><Pill status={q.status} /></td>
                  <td className="p-3 text-slate-600">{q.validUntil}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <QuoteBuilder seed={builder} settings={settings} services={services} onClose={() => setBuilder(null)} onSaved={(id) => { setBuilder(null); void load(); setOpenId(id); }} />
      <QuoteSheet quoteId={openId} timezone={settings.timezone} canWrite={canWrite} onClose={() => setOpenId(null)} onChanged={load}
        onEdit={(q, mode) => setBuilder({
          [mode === 'edit' ? 'editId' : 'reviseId']: q.id, customerName: q.customerName, customerEmail: q.customerEmail, customerPhone: q.customerPhone, notes: q.notes, terms: q.terms,
          items: (q.items ?? []).map((i) => ({ serviceId: '', description: i.description, quantity: String(i.quantity), unitPrice: (i.unitPriceCents / 100).toFixed(2), discountPercent: String(i.discountPercent || '') })),
        })} />
    </div>
  );
}

function QuoteBuilder({ seed, settings, services, onClose, onSaved }: {
  seed: QuoteDraftSeed | null; settings: Settings; services: Service[]; onClose: () => void; onSaved: (id: string) => void;
}) {
  const blank: Line = { serviceId: '', description: '', quantity: '1', unitPrice: '', discountPercent: '' };
  const [customer, setCustomer] = useState({ name: '', email: '', phone: '' });
  const [lines, setLines] = useState<Line[]>([blank]);
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('');
  const [validDays, setValidDays] = useState('');
  const { busy, run } = useAction();

  useEffect(() => {
    if (!seed) return;
    setCustomer({ name: seed.customerName ?? '', email: seed.customerEmail ?? '', phone: seed.customerPhone ?? '' });
    setLines(seed.items?.length ? seed.items : [blank]);
    setNotes(seed.notes ?? '');
    setTerms(seed.terms ?? settings.quoteTerms ?? '');
    setValidDays('');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when a new seed arrives
  }, [seed]);

  const priced = lines.map((l) => ({ quantity: Number(l.quantity) || 0, unitPriceCents: l.unitPrice === '' ? null : Math.round(Number(l.unitPrice) * 100), discountPercent: Number(l.discountPercent) || 0 }));
  const totals = previewTotals(priced, { registered: settings.vatRegistered, rateBps: settings.vatRateBps });
  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pickService = (i: number, id: string) => {
    const s = services.find((x) => x.id === id);
    setLine(i, { serviceId: id, description: s?.name ?? '', unitPrice: s?.priceCents != null ? (s.priceCents / 100).toFixed(2) : '' });
  };

  const save = async () => {
    const items = lines.filter((l) => l.description || l.serviceId).map((l) => {
      const svc = services.find((s) => s.id === l.serviceId);
      const unit = l.unitPrice === '' ? undefined : Math.round(Number(l.unitPrice) * 100);
      return {
        ...(l.serviceId ? { serviceId: l.serviceId } : {}),
        description: l.description || undefined,
        quantity: Number(l.quantity) || 1,
        // A catalogue line keeps the catalogue price unless it was changed.
        ...(unit !== undefined && !(svc && svc.priceCents === unit) ? { unitPriceCents: unit } : {}),
        discountPercent: Number(l.discountPercent) || 0,
      };
    });
    const body = {
      customerName: customer.name || undefined, customerEmail: customer.email || null, customerPhone: customer.phone || null, items,
      notes: notes || null, terms: terms || null, ...(validDays ? { validDays: Number(validDays) } : {}),
    };
    const res = seed?.editId
      ? await run(() => api<{ quote: QuoteRow }>(`/api/ops/quotes/${seed.editId}`, { method: 'PATCH', body }), 'Draft saved')
      : seed?.reviseId
        ? await run(() => api<{ quote: QuoteRow }>(`/api/ops/quotes/${seed.reviseId}/revise`, { method: 'POST', body }), 'Revision drafted')
        : await run(() => api<{ quote: QuoteRow }>('/api/ops/quotes', { method: 'POST', idempotent: true, body: { ...body, leadId: seed?.leadId } }), 'Draft created');
    if (res) onSaved(res.quote.id);
  };

  return (
    <Dialog open={Boolean(seed)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{seed?.editId ? 'Edit draft' : seed?.reviseId ? 'Revise quote' : 'New quote'}</DialogTitle>
          <DialogDescription>Saved as a draft. Nothing reaches the customer until you send it. {settings.vatRegistered ? `VAT ${settings.vatRateBps / 100}% is added.` : 'No VAT (not VAT registered — change in Settings).'}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Customer"><Input value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} /></Field>
          <Field label="Email"><Input type="email" value={customer.email} onChange={(e) => setCustomer({ ...customer, email: e.target.value })} /></Field>
          <Field label="Phone"><Input value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} /></Field>
        </div>
        <div className="space-y-2">
          <div className="grid grid-cols-[1.2fr_1.6fr_0.6fr_0.9fr_0.6fr_auto] gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Service</span><span>Description</span><span>Qty</span><span>Unit price (R)</span><span>Disc. %</span><span />
          </div>
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1.2fr_1.6fr_0.6fr_0.9fr_0.6fr_auto] gap-2">
              <NativeSelect value={l.serviceId} onChange={(e) => pickService(i, e.target.value)}>
                <option value="">Custom line</option>
                {services.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}{s.priceCents != null ? ` (${rand(s.priceCents)})` : ''}</option>)}
              </NativeSelect>
              <Input value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
              <Input value={l.quantity} inputMode="decimal" onChange={(e) => setLine(i, { quantity: e.target.value })} />
              <Input value={l.unitPrice} inputMode="decimal" placeholder="Price" onChange={(e) => setLine(i, { unitPrice: e.target.value })} />
              <Input value={l.discountPercent} inputMode="decimal" onChange={(e) => setLine(i, { discountPercent: e.target.value })} />
              <Button variant="ghost" size="icon" onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : [blank]))}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, blank])}><Plus className="h-4 w-4 mr-1" />Line</Button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Notes (shown on the quote)"><Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <Field label="Terms"><Textarea rows={3} value={terms} onChange={(e) => setTerms(e.target.value)} /></Field>
          <Field label={`Valid for (days, default ${settings.quoteValidDays})`}><Input value={validDays} inputMode="numeric" onChange={(e) => setValidDays(e.target.value)} /></Field>
          <dl className="text-sm self-end space-y-0.5">
            <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{rand(totals.subtotal)}</dd></div>
            {totals.discount ? <div className="flex justify-between"><dt>Discount</dt><dd className="tabular-nums">−{rand(totals.discount)}</dd></div> : null}
            {settings.vatRegistered ? <div className="flex justify-between"><dt>VAT</dt><dd className="tabular-nums">{rand(totals.vat)}</dd></div> : null}
            <div className="flex justify-between font-bold border-t pt-1"><dt>Total</dt><dd className="tabular-nums">{rand(totals.total)}</dd></div>
          </dl>
        </div>
        <Button onClick={save} disabled={busy || (!customer.name && !seed?.leadId)}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save draft'}</Button>
      </DialogContent>
    </Dialog>
  );
}

function QuoteSheet({ quoteId, timezone, canWrite, onClose, onChanged, onEdit }: {
  quoteId: string | null; timezone: string; canWrite: boolean; onClose: () => void; onChanged: () => void; onEdit: (q: QuoteRow, mode: 'edit' | 'revise') => void;
}) {
  const [quote, setQuote] = useState<QuoteRow | null>(null);
  const [message, setMessage] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [business, setBusiness] = useState<QuoteDocBusiness>({ name: '' });
  const { busy, run, toast } = useAction();

  const load = useCallback(async () => {
    if (!quoteId) return;
    const res = await run(() => api<{ quote: QuoteRow; business: QuoteDocBusiness }>(`/api/ops/quotes/${quoteId}?document=1`));
    if (res) { setQuote(res.quote); setBusiness(res.business); }
  }, [quoteId, run]);
  useEffect(() => { setQuote(null); setLink(null); void load(); }, [load]);

  const send = async () => {
    const res = await run(() => api<{ link: string; emailed: boolean; emailError?: string }>(`/api/ops/quotes/${quoteId}/send`, { method: 'POST', idempotent: true, body: { message: message || undefined } }));
    if (!res) return;
    setLink(res.link);
    toast({ title: res.emailed ? 'Quote emailed' : 'Quote marked sent', description: res.emailed ? 'The customer can view and accept it online.' : `${res.emailError ?? 'No email was sent'}. Share the link below instead.` });
    await load(); onChanged();
  };
  const decide = async (decision: 'accepted' | 'declined') => {
    await run(() => api(`/api/ops/quotes/${quoteId}/decision`, { method: 'POST', body: { decision } }), `Recorded as ${decision}`);
    await load(); onChanged();
  };

  return (
    <Sheet open={Boolean(quoteId)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent className="w-full sm:max-w-3xl overflow-y-auto">
        {!quote ? <div className="py-20 text-center"><Loader2 className="h-5 w-5 animate-spin inline" /></div> : (
          <div className="space-y-5">
            <SheetHeader>
              <SheetTitle className="flex items-center gap-2">Quote {quote.number} <Pill status={quote.status} /></SheetTitle>
              <SheetDescription>
                {quote.sentAt ? `Sent ${when(quote.sentAt, timezone)}. ` : ''}{quote.viewedAt ? `Opened ${when(quote.viewedAt, timezone)}. ` : ''}
                {quote.decidedAt ? `${quote.status === 'accepted' ? 'Accepted' : 'Declined'} ${when(quote.decidedAt, timezone)} by ${quote.decidedBy}.` : ''}
              </SheetDescription>
            </SheetHeader>
            {canWrite ? (
              <div className="flex flex-wrap gap-2">
                {quote.status === 'draft' ? <Button size="sm" variant="outline" onClick={() => onEdit(quote, 'edit')}>Edit</Button> : null}
                {['sent', 'viewed', 'declined', 'expired'].includes(quote.status) ? <Button size="sm" variant="outline" onClick={() => onEdit(quote, 'revise')}>Revise</Button> : null}
                {['sent', 'viewed'].includes(quote.status) ? (
                  <>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => decide('accepted')}>Customer accepted</Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => decide('declined')}>Customer declined</Button>
                  </>
                ) : null}
                <Button size="sm" variant="ghost" asChild><Link href={`/business/operations/quotes/${quote.id}/print`} target="_blank"><Printer className="h-4 w-4 mr-1" />Print / PDF</Link></Button>
              </div>
            ) : null}
            {canWrite && ['draft', 'sent', 'viewed'].includes(quote.status) ? (
              <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                <Textarea rows={2} placeholder="A short message with the quote (optional)" value={message} onChange={(e) => setMessage(e.target.value)} />
                <Button size="sm" disabled={busy} onClick={send}>
                  <Send className="h-4 w-4 mr-1" />{quote.status === 'draft' ? 'Send to customer' : 'Send again (new link)'}
                </Button>
                {!quote.customerEmail ? <p className="text-xs text-amber-700">No email on this quote: it will be marked sent and you get a link to share (e.g. on WhatsApp).</p> : null}
                {link ? (
                  <div className="flex gap-2">
                    <Input readOnly value={link} />
                    <Button size="icon" variant="outline" onClick={() => { void navigator.clipboard.writeText(link); toast({ title: 'Link copied' }); }}><Copy className="h-4 w-4" /></Button>
                  </div>
                ) : null}
              </div>
            ) : null}
            <QuoteDocument quote={quote} business={business} />
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
