'use client';

import { use, useEffect, useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { rand, timeOnly, todayIn } from '@/components/ops/client';

interface Profile {
  business: { id: string; name: string; logoUrl: string | null; phone: string | null; address: string | null };
  timezone: string; bookingOpen: boolean;
  services: Array<{ id: string; name: string; description: string | null; durationMinutes: number; priceCents: number | null }>;
  staff: Array<{ userId: string; name: string }>;
}
interface Slot { startsAt: string; staffUserId: string | null; label: string }

const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** Online booking for a business's customers. */
export default function BookPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [serviceId, setServiceId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [from, setFrom] = useState('');
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [f, setF] = useState({ name: '', email: '', phone: '', notes: '', vbl_hp_check: '' });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ when: string; emailed: boolean; manageLink?: string } | null>(null);

  useEffect(() => {
    fetch(`/api/public/ops/${businessId}`).then(async (r) => {
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Not found');
      setProfile(j);
      setFrom(todayIn(j.timezone));
      if (j.services[0]) setServiceId(j.services[0].id);
    }).catch((e) => setError(e.message));
  }, [businessId]);

  useEffect(() => {
    if (!serviceId || !from) return;
    setSlots(null); setSlot(null);
    fetch(`/api/public/ops/${businessId}/slots?serviceId=${serviceId}&from=${from}&days=7${staffId ? `&staffUserId=${staffId}` : ''}`)
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); setSlots(j.slots); })
      .catch(() => setSlots([]));
  }, [businessId, serviceId, staffId, from]);

  const book = async () => {
    if (!slot) return;
    setBusy(true); setError(null);
    try {
      const r = await fetch(`/api/public/ops/${businessId}/book`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ serviceId, startsAt: slot.startsAt, staffUserId: slot.staffUserId, name: f.name, email: f.email, phone: f.phone || null, notes: f.notes || null, vbl_hp_check: f.vbl_hp_check }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'That did not work.');
      setDone({ when: j.booking.when, emailed: j.emailed, manageLink: j.manageLink });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work.');
      setSlot(null);
      setFrom((d) => d); // refresh slots
    } finally {
      setBusy(false);
    }
  };

  if (error && !profile) return <main className="max-w-xl mx-auto py-24 px-4 text-center">{error}</main>;
  if (!profile) return <main className="py-32 text-center"><Loader2 className="h-6 w-6 animate-spin inline" /></main>;
  const tz = profile.timezone;
  const byDay = (slots ?? []).reduce<Record<string, Slot[]>>((acc, s) => {
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(s.startsAt));
    (acc[d] ||= []).push(s);
    return acc;
  }, {});

  return (
    <main className="max-w-2xl mx-auto py-10 px-4 space-y-6">
      <header className="flex items-center gap-3">
        {profile.business.logoUrl ? <img src={profile.business.logoUrl} alt="" className="h-12 w-12 rounded-lg object-cover" /> : null}
        <div>
          <h1 className="text-2xl font-bold">Book with {profile.business.name}</h1>
          {profile.business.address ? <p className="text-sm text-slate-600">{profile.business.address}</p> : null}
        </div>
      </header>

      {done ? (
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 space-y-2">
          <p className="flex items-center gap-2 text-lg font-semibold"><CheckCircle2 className="h-6 w-6 text-emerald-600" />You’re booked: {done.when}</p>
          <p className="text-sm">{done.emailed ? 'We emailed you a confirmation with a link to view or cancel it.' : 'Keep this link to view or cancel your booking:'}</p>
          {!done.emailed && done.manageLink ? <a className="text-sm text-blue-700 underline break-all" href={done.manageLink}>{done.manageLink}</a> : null}
        </section>
      ) : !profile.bookingOpen ? (
        <p className="rounded-xl border p-6 text-slate-700">{profile.business.name} is not taking bookings online right now.{profile.business.phone ? ` Call ${profile.business.phone}.` : ''}</p>
      ) : (
        <>
          <section className="space-y-2">
            <h2 className="font-semibold">1. Choose a service</h2>
            <div className="grid gap-2">
              {profile.services.map((s) => (
                <button key={s.id} onClick={() => setServiceId(s.id)} className={`text-left rounded-xl border p-3 ${serviceId === s.id ? 'border-slate-900 ring-2 ring-slate-900' : 'hover:bg-slate-50'}`}>
                  <span className="flex justify-between font-semibold"><span>{s.name}</span><span>{s.priceCents != null ? rand(s.priceCents) : ''}</span></span>
                  <span className="text-sm text-slate-600">{s.durationMinutes} min{s.description ? ` · ${s.description}` : ''}</span>
                </button>
              ))}
            </div>
            {profile.staff.length > 1 ? (
              <select value={staffId} onChange={(e) => setStaffId(e.target.value)} className="h-10 rounded-md border px-3 text-sm">
                <option value="">Anyone available</option>
                {profile.staff.map((s) => <option key={s.userId} value={s.userId}>{s.name}</option>)}
              </select>
            ) : null}
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">2. Choose a time <span className="text-xs font-normal text-slate-500">({tz})</span></h2>
              <span className="flex gap-1">
                <Button size="sm" variant="outline" disabled={from <= todayIn(tz)} onClick={() => setFrom(addDays(from, -7))}>Earlier</Button>
                <Button size="sm" variant="outline" onClick={() => setFrom(addDays(from, 7))}>Later</Button>
              </span>
            </div>
            {!slots ? <Loader2 className="h-4 w-4 animate-spin" /> : Object.keys(byDay).length === 0 ? <p className="text-sm text-slate-500">No open times this week. Try later dates.</p> : (
              Object.entries(byDay).map(([day, list]) => (
                <div key={day}>
                  <p className="text-sm font-semibold mt-2">{new Intl.DateTimeFormat('en-ZA', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(list[0].startsAt))}</p>
                  <div className="flex flex-wrap gap-1.5 mt-1">
                    {list.map((s) => (
                      <button key={`${s.startsAt}-${s.staffUserId}`} onClick={() => setSlot(s)} className={`rounded-md border px-2.5 py-1 text-sm tabular-nums ${slot === s ? 'bg-slate-900 text-white' : 'hover:bg-slate-50'}`}>
                        {timeOnly(s.startsAt, tz)}
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold">3. Your details</h2>
            <Input placeholder="Your name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            <Input placeholder="Email (for your confirmation)" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            <Input placeholder="Phone (optional)" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
            <Textarea placeholder="Anything the business should know (optional)" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
            <input tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={f.vbl_hp_check} onChange={(e) => setF({ ...f, vbl_hp_check: e.target.value })} />
            {error ? <p className="text-sm text-rose-700">{error}</p> : null}
            <Button disabled={busy || !slot || !f.name.trim() || !f.email.trim()} onClick={book}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : slot ? `Book ${new Intl.DateTimeFormat('en-ZA', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(slot.startsAt))}` : 'Choose a time'}
            </Button>
          </section>
        </>
      )}
      <p className="text-xs text-slate-500">Bookings by VerifiedBizLink.</p>
    </main>
  );
}
