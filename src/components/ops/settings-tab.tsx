'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, Loader2, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, hhmmToMinutes, minutesToHHMM, rand, when, zonedIso, type HoursBlock, type Service, type SettingsPayload } from './client';
import { Field, useAction } from './bits';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const JARVIS_LEVELS = [
  { key: 'off', label: 'Off', text: 'Jarvis cannot see or do anything in your operations.' },
  { key: 'observe', label: 'Observe', text: 'Jarvis can read your leads, quotes, bookings and summary. It cannot change anything.' },
  { key: 'assist', label: 'Assist', text: 'Jarvis can add leads, notes and follow-ups and prepare draft quotes priced from your services. Bookings, sending quotes, cancelling, discounts and typed prices wait for your approval.' },
  { key: 'execute', label: 'Execute', text: 'As Assist, and Jarvis can also book open slots and record a customer’s decision directly. Sending quotes, cancelling or moving bookings, discounts and typed prices still wait for your approval.' },
];

export function SettingsTab({ data, businessId, onChanged }: { data: SettingsPayload; businessId: string; onChanged: () => void }) {
  const [s, setS] = useState(data.settings);
  const { busy, run, toast } = useAction();
  useEffect(() => setS(data.settings), [data.settings]);
  const can = data.canManage;

  const save = async (patch: Partial<typeof s>) => {
    const res = await run(() => api('/api/ops/settings', { method: 'PATCH', body: patch }), 'Saved');
    if (res) onChanged();
  };
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const bookLink = `${origin}/book/${businessId}`;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="rounded-xl border bg-white p-5 space-y-4">
        <h3 className="font-bold">Quotes & VAT</h3>
        <div className="grid grid-cols-2 gap-3">
          <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" disabled={!can} checked={s.vatRegistered} onChange={(e) => setS({ ...s, vatRegistered: e.target.checked })} />VAT registered (add VAT to quotes)</label>
          <Field label="VAT rate %"><Input disabled={!can || !s.vatRegistered} value={s.vatRateBps / 100} inputMode="decimal" onChange={(e) => setS({ ...s, vatRateBps: Math.round(Number(e.target.value) * 100) || 0 })} /></Field>
          <Field label="VAT number"><Input disabled={!can || !s.vatRegistered} value={s.vatNumber ?? ''} onChange={(e) => setS({ ...s, vatNumber: e.target.value || null })} /></Field>
          <Field label="Quote number prefix"><Input disabled={!can} value={s.quotePrefix} onChange={(e) => setS({ ...s, quotePrefix: e.target.value })} /></Field>
          <Field label="Quotes valid for (days)"><Input disabled={!can} value={s.quoteValidDays} inputMode="numeric" onChange={(e) => setS({ ...s, quoteValidDays: Number(e.target.value) || 1 })} /></Field>
          <Field label="Standard terms" className="col-span-2"><Textarea disabled={!can} rows={3} value={s.quoteTerms ?? ''} onChange={(e) => setS({ ...s, quoteTerms: e.target.value || null })} /></Field>
        </div>
        {can ? <Button disabled={busy} onClick={() => save({ vatRegistered: s.vatRegistered, vatRateBps: s.vatRateBps, vatNumber: s.vatNumber, quotePrefix: s.quotePrefix, quoteValidDays: s.quoteValidDays, quoteTerms: s.quoteTerms })}>Save</Button> : null}
      </section>

      <section className="rounded-xl border bg-white p-5 space-y-4">
        <h3 className="font-bold">Bookings & enquiries</h3>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Time zone"><Input disabled={!can} value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })} /></Field>
          <Field label="Slot grid (minutes)"><Input disabled={!can} value={s.bookingSlotMinutes} inputMode="numeric" onChange={(e) => setS({ ...s, bookingSlotMinutes: Number(e.target.value) || 30 })} /></Field>
          <Field label="Minimum notice (minutes)"><Input disabled={!can} value={s.bookingNoticeMinutes} inputMode="numeric" onChange={(e) => setS({ ...s, bookingNoticeMinutes: Number(e.target.value) || 0 })} /></Field>
          <Field label="Book up to (days ahead)"><Input disabled={!can} value={s.bookingHorizonDays} inputMode="numeric" onChange={(e) => setS({ ...s, bookingHorizonDays: Number(e.target.value) || 1 })} /></Field>
          <Field label="Reminder (hours before; 0 = none)"><Input disabled={!can} value={s.reminderHoursBefore} inputMode="numeric" onChange={(e) => setS({ ...s, reminderHoursBefore: Number(e.target.value) || 0 })} /></Field>
          <div />
          <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" disabled={!can} checked={s.publicEnquiryEnabled} onChange={(e) => setS({ ...s, publicEnquiryEnabled: e.target.checked })} />Take enquiries on my VerifiedBizLink profile</label>
          <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" disabled={!can} checked={s.publicBookingEnabled} onChange={(e) => setS({ ...s, publicBookingEnabled: e.target.checked })} />Let customers book online</label>
        </div>
        {s.publicBookingEnabled ? (
          <div className="flex gap-2"><Input readOnly value={bookLink} /><Button size="icon" variant="outline" onClick={() => { void navigator.clipboard.writeText(bookLink); toast({ title: 'Booking link copied' }); }}><Copy className="h-4 w-4" /></Button></div>
        ) : null}
        {can ? <Button disabled={busy} onClick={() => save({
          timezone: s.timezone, bookingSlotMinutes: s.bookingSlotMinutes, bookingNoticeMinutes: s.bookingNoticeMinutes, bookingHorizonDays: s.bookingHorizonDays,
          reminderHoursBefore: s.reminderHoursBefore, publicEnquiryEnabled: s.publicEnquiryEnabled, publicBookingEnabled: s.publicBookingEnabled,
        })}>Save</Button> : null}
      </section>

      <ServicesEditor services={data.services} can={can} onChanged={onChanged} />

      <section className="rounded-xl border bg-white p-5 space-y-4">
        <h3 className="font-bold">Working hours</h3>
        <p className="text-sm text-slate-600">The business’s hours. Give a staff member their own hours to book by staff calendar instead.</p>
        <HoursEditor title="Business hours" hours={data.hours} userId={null} can={can} onChanged={onChanged} />
        {data.staff.map((m) => (
          <HoursEditor key={m.userId} title={`${m.name} (${m.role})`} hours={m.hours ?? []} userId={m.userId} can={can} onChanged={onChanged} collapsible />
        ))}
        <TimeOff timezone={s.timezone} can={can} />
      </section>

      <section className="rounded-xl border bg-white p-5 space-y-3 lg:col-span-2">
        <h3 className="font-bold">Jarvis</h3>
        <p className="text-sm text-slate-600">How far the Jarvis assistant may act in your operations. Everything it does is logged, and anything it asks you to approve appears under the Jarvis tab.</p>
        <div className="grid gap-2 md:grid-cols-4">
          {JARVIS_LEVELS.map((l) => (
            <button key={l.key} disabled={!data.canConfigureJarvis || busy} onClick={() => save({ jarvisLevel: l.key as typeof s.jarvisLevel })}
              className={`text-left rounded-lg border p-3 text-sm ${s.jarvisLevel === l.key ? 'border-slate-900 ring-2 ring-slate-900' : 'hover:bg-slate-50'} disabled:cursor-not-allowed`}>
              <p className="font-semibold">{l.label}</p>
              <p className="text-xs text-slate-600 mt-1">{l.text}</p>
            </button>
          ))}
        </div>
        {!data.canConfigureJarvis ? <p className="text-xs text-slate-500">Only the business owner can change this.</p> : null}
      </section>
    </div>
  );
}

function ServicesEditor({ services, can, onChanged }: { services: Service[]; can: boolean; onChanged: () => void }) {
  const blank = { name: '', durationMinutes: '60', bufferMinutes: '0', price: '', bookableOnline: true };
  const [f, setF] = useState(blank);
  const { busy, run } = useAction();
  const add = async () => {
    const ok = await run(() => api('/api/ops/services', { method: 'POST', body: {
      name: f.name, durationMinutes: Number(f.durationMinutes), bufferMinutes: Number(f.bufferMinutes) || 0,
      priceCents: f.price === '' ? null : Math.round(Number(f.price) * 100), bookableOnline: f.bookableOnline,
    } }), 'Service added');
    if (ok) { setF(blank); onChanged(); }
  };
  const patch = async (id: string, body: Record<string, unknown>) => { if (await run(() => api(`/api/ops/services/${id}`, { method: 'PATCH', body }), 'Saved')) onChanged(); };
  return (
    <section className="rounded-xl border bg-white p-5 space-y-3">
      <h3 className="font-bold">Services</h3>
      <p className="text-sm text-slate-600">What customers book and what quotes are priced from. A service without a price can be booked but must be priced on each quote.</p>
      <ul className="divide-y divide-slate-100 text-sm">
        {services.map((s) => (
          <li key={s.id} className={`py-2 flex flex-wrap items-center gap-2 ${s.isActive ? '' : 'opacity-50'}`}>
            <span className="flex-1 min-w-[140px] font-medium">{s.name}</span>
            <span className="text-slate-600">{s.durationMinutes} min{s.bufferMinutes ? ` + ${s.bufferMinutes}` : ''}</span>
            <span className="w-24 text-right tabular-nums">{s.priceCents == null ? 'No price' : rand(s.priceCents)}</span>
            {can ? (
              <>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => { const v = window.prompt('Price in Rand (empty = no price):', s.priceCents == null ? '' : String(s.priceCents / 100)); if (v !== null) void patch(s.id, { priceCents: v.trim() === '' ? null : Math.round(Number(v) * 100) }); }}>Price</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => patch(s.id, { bookableOnline: !s.bookableOnline })}>{s.bookableOnline ? 'Online ✓' : 'Not online'}</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => patch(s.id, { isActive: !s.isActive })}>{s.isActive ? 'Retire' : 'Restore'}</Button>
              </>
            ) : null}
          </li>
        ))}
      </ul>
      {can ? (
        <div className="grid grid-cols-[2fr_1fr_1fr_1fr_auto] gap-2 items-end">
          <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Minutes"><Input value={f.durationMinutes} inputMode="numeric" onChange={(e) => setF({ ...f, durationMinutes: e.target.value })} /></Field>
          <Field label="Buffer after"><Input value={f.bufferMinutes} inputMode="numeric" onChange={(e) => setF({ ...f, bufferMinutes: e.target.value })} /></Field>
          <Field label="Price (R)"><Input value={f.price} inputMode="decimal" onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
          <Button disabled={busy || !f.name} onClick={add}><Plus className="h-4 w-4" /></Button>
        </div>
      ) : null}
    </section>
  );
}

function HoursEditor({ title, hours, userId, can, onChanged, collapsible }: { title: string; hours: HoursBlock[]; userId: string | null; can: boolean; onChanged: () => void; collapsible?: boolean }) {
  const [open, setOpen] = useState(!collapsible || hours.length > 0);
  const [rows, setRows] = useState(() => DAYS.map((_, wd) => {
    const b = hours.find((h) => h.weekday === wd);
    return { open: Boolean(b), start: b ? minutesToHHMM(b.startMinute) : '08:00', end: b ? minutesToHHMM(b.endMinute) : '17:00' };
  }));
  const { busy, run } = useAction();
  const save = async () => {
    const blocks = rows.flatMap((r, weekday) => (r.open ? [{ weekday, startMinute: hhmmToMinutes(r.start), endMinute: hhmmToMinutes(r.end) }] : []));
    if (await run(() => api('/api/ops/hours', { method: 'PUT', body: { userId, blocks } }), 'Hours saved')) onChanged();
  };
  if (!open) return <button className="text-sm text-blue-700 hover:underline block" onClick={() => setOpen(true)}>Set own hours for {title}</button>;
  return (
    <div className="rounded-lg border border-slate-200 p-3 space-y-2">
      <p className="text-sm font-semibold">{title}</p>
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2 text-sm">
          <label className="w-28 flex items-center gap-2"><input type="checkbox" disabled={!can} checked={r.open} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, open: e.target.checked } : x)))} />{DAYS[i].slice(0, 3)}</label>
          {r.open ? (
            <>
              <Input type="time" disabled={!can} className="w-28 h-8" value={r.start} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
              <span>–</span>
              <Input type="time" disabled={!can} className="w-28 h-8" value={r.end} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} />
            </>
          ) : <span className="text-slate-400">Closed</span>}
        </div>
      ))}
      {can ? (
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={save}>Save hours</Button>
          {userId && hours.length ? <Button size="sm" variant="ghost" disabled={busy} onClick={async () => { if (await run(() => api('/api/ops/hours', { method: 'PUT', body: { userId, blocks: [] } }), 'Uses business hours again')) onChanged(); }}>Use business hours</Button> : null}
        </div>
      ) : null}
    </div>
  );
}

function TimeOff({ timezone, can }: { timezone: string; can: boolean }) {
  const [items, setItems] = useState<Array<{ id: string; startsAt: string; endsAt: string; reason: string | null; userId: string | null }>>([]);
  const [f, setF] = useState({ from: '', to: '', reason: '' });
  const { busy, run } = useAction();
  const load = useCallback(() => api<{ timeOff: typeof items }>('/api/ops/time-off').then((r) => setItems(r.timeOff)).catch(() => {}), []);
  useEffect(() => { void load(); }, [load]);
  const add = async () => {
    const [fd, ft] = f.from.split('T');
    const [td, tt] = f.to.split('T');
    if (await run(() => api('/api/ops/time-off', { method: 'POST', body: { startsAt: zonedIso(fd, ft, timezone), endsAt: zonedIso(td, tt, timezone), reason: f.reason || undefined } }), 'Added')) {
      setF({ from: '', to: '', reason: '' }); void load();
    }
  };
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">Closed / time off</p>
      {items.map((t) => (
        <div key={t.id} className="flex items-center justify-between text-sm">
          <span>{when(t.startsAt, timezone)} – {when(t.endsAt, timezone)}{t.reason ? ` · ${t.reason}` : ''}{t.userId ? ' (one person)' : ''}</span>
          {can ? <Button size="icon" variant="ghost" disabled={busy} onClick={async () => { if (await run(() => api(`/api/ops/time-off/${t.id}`, { method: 'DELETE' }))) void load(); }}><Trash2 className="h-4 w-4" /></Button> : null}
        </div>
      ))}
      {can ? (
        <div className="flex flex-wrap gap-2">
          <Input type="datetime-local" className="w-auto" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          <Input type="datetime-local" className="w-auto" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
          <Input placeholder="Reason" className="flex-1 min-w-[100px]" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
          <Button size="sm" disabled={busy || !f.from || !f.to} onClick={add}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Add'}</Button>
        </div>
      ) : null}
    </div>
  );
}
