'use client';

import { use, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Printer, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { QuoteDocument, type QuoteDocBusiness, type QuoteDocData } from '@/components/ops/quote-document';

/** The customer's quote: view, print/save as PDF, accept or decline. No account needed. */
export default function CustomerQuotePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [data, setData] = useState<{ quote: QuoteDocData; business: QuoteDocBusiness } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const load = () => fetch(`/api/public/quotes/${token}`, { cache: 'no-store' }).then(async (r) => {
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? 'This quote could not be opened.');
    setData(j);
    setName((n) => n || j.quote.customerName);
  }).catch((e) => setError(e.message));
  useEffect(() => { void load(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const decide = async (decision: 'accepted' | 'declined') => {
    setBusy(true);
    try {
      const r = await fetch(`/api/public/quotes/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision, name, note: note || undefined }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'That did not work.');
      setDone(decision);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) return <main className="max-w-xl mx-auto py-24 px-4 text-center text-slate-700">{error}</main>;
  if (!data) return <main className="py-32 text-center"><Loader2 className="h-6 w-6 animate-spin inline" /></main>;
  const open = ['sent', 'viewed'].includes(data.quote.status);
  return (
    <main className="max-w-3xl mx-auto p-4 sm:p-8 space-y-4 print:p-0">
      <div className="flex justify-end print:hidden"><Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4 mr-1" />Print / save as PDF</Button></div>
      <QuoteDocument quote={data.quote} business={data.business} />
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 print:hidden">
        {done || data.quote.status === 'accepted' || data.quote.status === 'declined' ? (
          <p className="flex items-center gap-2 font-semibold">
            {data.quote.status === 'accepted' ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <XCircle className="h-5 w-5 text-rose-600" />}
            You {data.quote.status} this quote. {data.business.name} has been told{data.quote.status === 'accepted' ? ' and will be in touch' : ''}.
          </p>
        ) : data.quote.status === 'expired' ? (
          <p>This quote has expired. Please contact {data.business.name}{data.business.phone ? ` on ${data.business.phone}` : ''} for an updated one.</p>
        ) : open ? (
          <>
            <p className="font-semibold">Your answer</p>
            <Input placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} />
            <Textarea placeholder="A note for the business (optional)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            {error ? <p className="text-sm text-rose-700">{error}</p> : null}
            <div className="flex gap-2">
              <Button disabled={busy || !name.trim()} onClick={() => decide('accepted')}>Accept quote</Button>
              <Button variant="outline" disabled={busy || !name.trim()} onClick={() => decide('declined')}>Decline</Button>
            </div>
          </>
        ) : <p>This quote is no longer open.</p>}
        <p className="text-xs text-slate-500">Sent through VerifiedBizLink on behalf of {data.business.name}.</p>
      </section>
    </main>
  );
}
