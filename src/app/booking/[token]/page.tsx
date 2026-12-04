'use client';

import { use, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface View { booking: { serviceName: string; status: string; customerName: string; when: string }; business: { name: string; phone: string | null; address: string | null }; canCancel: boolean }

/** The customer's booking: see it, or cancel it. */
export default function ManageBookingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => fetch(`/api/public/bookings/${token}`, { cache: 'no-store' }).then(async (r) => {
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? 'This booking could not be opened.');
    setView(j);
  }).catch((e) => setError(e.message));
  useEffect(() => { void load(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const cancel = async () => {
    if (!window.confirm('Cancel this booking?')) return;
    setBusy(true);
    const r = await fetch(`/api/public/bookings/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: reason || undefined }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) setError(j.error ?? 'That did not work.');
    else { setView((v) => (v ? { ...v, booking: { ...v.booking, status: 'cancelled' }, canCancel: false } : v)); }
  };

  if (error && !view) return <main className="max-w-xl mx-auto py-24 px-4 text-center text-slate-700">{error}</main>;
  if (!view) return <main className="py-32 text-center"><Loader2 className="h-6 w-6 animate-spin inline" /></main>;
  return (
    <main className="max-w-lg mx-auto py-16 px-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
        <p className="text-sm text-slate-500">{view.business.name}</p>
        <h1 className="text-xl font-bold">{view.booking.serviceName}</h1>
        <p className="text-lg">{view.booking.when}</p>
        <p className="text-sm">Booked for {view.booking.customerName} · <span className="capitalize font-semibold">{view.booking.status.replace('_', ' ')}</span></p>
        {view.business.address ? <p className="text-sm text-slate-600">{view.business.address}</p> : null}
        {view.business.phone ? <p className="text-sm text-slate-600">Questions? Call {view.business.phone}</p> : null}
        {view.canCancel ? (
          <div className="space-y-2 pt-2 border-t">
            <Input placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
            {error ? <p className="text-sm text-rose-700">{error}</p> : null}
            <Button variant="destructive" disabled={busy} onClick={cancel}>Cancel booking</Button>
          </div>
        ) : null}
      </div>
    </main>
  );
}
