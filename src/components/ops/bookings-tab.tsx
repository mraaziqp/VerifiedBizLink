'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { api, dayLabel, timeOnly, todayIn, when, zonedIso, type Service, type Settings, type StaffMember } from './client';
import { Field, NativeSelect, Pill, Empty, useAction } from './bits';

export interface BookingRow {
  id: string; serviceId: string | null; serviceName: string; staffUserId: string | null; leadId: string | null; customerName: string;
  customerEmail: string | null; customerPhone: string | null; startsAt: string; endsAt: string; status: string; source: string; notes: string | null;
  cancelReason: string | null;
}
export interface BookingSeed { leadId?: string; customerName?: string; customerEmail?: string | null; customerPhone?: string | null; quoteId?: string }
interface Slot { startsAt: string; endsAt: string; staffUserId: string | null; label: string }

const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

export function BookingsTab({ settings, services, staff, canWrite, seed, onSeedUsed }: {
  settings: Settings; services: Service[]; staff: StaffMember[]; canWrite: boolean; seed: BookingSeed | null; onSeedUsed: () => void;
}) {
  const tz = settings.timezone;
  const [start, setStart] = useState(todayIn(tz));
  const [staffFilter, setStaffFilter] = useState('');
  const [bookings, setBookings] = useState<BookingRow[] | null>(null);
  const [creating, setCreating] = useState<BookingSeed | null>(null);
  const [moving, setMoving] = useState<BookingRow | null>(null);
  const { busy, run } = useAction();
  const staffName = (id: string | null) => (id ? staff.find((s) => s.userId === id)?.name ?? 'Staff' : null);

  const load = useCallback(async () => {
    const from = zonedIso(start, '00:00', tz);
    const to = zonedIso(addDays(start, 7), '00:00', tz);
    const res = await run(() => api<{ bookings: BookingRow[] }>(`/api/ops/bookings?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${staffFilter ? `&staffUserId=${staffFilter}` : ''}`));
    if (res) setBookings(res.bookings);
  }, [start, staffFilter, tz, run]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (seed) { setCreating(seed); onSeedUsed(); } }, [seed, onSeedUsed]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(start, i)), [start]);
  const byDay = (date: string) => (bookings ?? []).filter((b) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(b.startsAt)) === date);

  const act = async (b: BookingRow, action: string, extra: Record<string, unknown> = {}) => {
    await run(() => api(`/api/ops/bookings/${b.id}`, { method: 'PATCH', body: { action, ...extra } }), action === 'cancel' ? 'Cancelled' : 'Updated');
    await load();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" onClick={() => setStart(addDays(start, -7))}><ChevronLeft className="h-4 w-4" /></Button>
        <Button variant="outline" onClick={() => setStart(todayIn(tz))}>Today</Button>
        <Button variant="outline" size="icon" onClick={() => setStart(addDays(start, 7))}><ChevronRight className="h-4 w-4" /></Button>
        <span className="text-sm font-semibold ml-2">{dayLabel(zonedIso(start, '12:00', tz), tz)} – {dayLabel(zonedIso(addDays(start, 6), '12:00', tz), tz)}</span>
        <div className="flex-1" />
        {staff.length > 1 ? (
          <NativeSelect value={staffFilter} onChange={(e) => setStaffFilter(e.target.value)} className="w-44">
            <option value="">Everyone</option>
            {staff.map((s) => <option key={s.userId} value={s.userId}>{s.name}</option>)}
          </NativeSelect>
        ) : null}
        {canWrite ? <Button onClick={() => setCreating({})}><Plus className="h-4 w-4 mr-1" />New booking</Button> : null}
      </div>

      {!bookings ? <div className="py-10 text-center"><Loader2 className="h-5 w-5 animate-spin inline" /></div> : (
        <div className="space-y-3">
          {days.map((d) => {
            const list = byDay(d);
            return (
              <section key={d} className="rounded-xl border border-slate-200 bg-white">
                <h3 className="px-4 py-2 text-sm font-bold border-b border-slate-100">{dayLabel(zonedIso(d, '12:00', tz), tz)}</h3>
                {list.length === 0 ? <p className="px-4 py-3 text-sm text-slate-400">No bookings</p> : (
                  <ul className="divide-y divide-slate-100">
                    {list.map((b) => (
                      <li key={b.id} className="px-4 py-3 flex flex-wrap items-center gap-3 text-sm">
                        <span className="w-24 font-semibold tabular-nums">{timeOnly(b.startsAt, tz)}–{timeOnly(b.endsAt, tz)}</span>
                        <span className="flex-1 min-w-[160px]">
                          <span className="font-medium">{b.customerName}</span> · {b.serviceName}
                          {staffName(b.staffUserId) ? <span className="text-slate-500"> · {staffName(b.staffUserId)}</span> : null}
                          {b.customerPhone ? <span className="text-slate-500"> · {b.customerPhone}</span> : null}
                          {b.source === 'online' ? <span className="ml-1 text-[11px] text-blue-700">(online)</span> : null}
                          {b.cancelReason ? <span className="block text-xs text-rose-700">{b.cancelReason}</span> : null}
                        </span>
                        <Pill status={b.status} />
                        {canWrite && b.status === 'confirmed' ? (
                          <span className="flex gap-1">
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMoving(b)}>Move</Button>
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { const reason = window.prompt('Reason for cancelling (sent to the customer):') ?? undefined; if (reason !== undefined) void act(b, 'cancel', { reason: reason || undefined }); }}>Cancel</Button>
                            {new Date(b.startsAt) <= new Date() ? (
                              <>
                                <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(b, 'complete')}>Done</Button>
                                <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(b, 'no_show')}>No-show</Button>
                              </>
                            ) : null}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
      {services.length === 0 && canWrite ? <Empty>Add your services and working hours in Settings to see open times.</Empty> : null}

      <BookingDialog seed={creating} moving={null} settings={settings} services={services} staff={staff} onClose={() => setCreating(null)} onDone={() => { setCreating(null); void load(); }} />
      <BookingDialog seed={moving ? {} : null} moving={moving} settings={settings} services={services} staff={staff} onClose={() => setMoving(null)} onDone={() => { setMoving(null); void load(); }} />
    </div>
  );
}

function BookingDialog({ seed, moving, settings, services, staff, onClose, onDone }: {
  seed: BookingSeed | null; moving: BookingRow | null; settings: Settings; services: Service[]; staff: StaffMember[]; onClose: () => void; onDone: () => void;
}) {
  const tz = settings.timezone;
  const [serviceId, setServiceId] = useState('');
  const [date, setDate] = useState(todayIn(tz));
  const [staffId, setStaffId] = useState('');
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [custom, setCustom] = useState('');
  const [customer, setCustomer] = useState({ name: '', email: '', phone: '', notes: '' });
  const [notify, setNotify] = useState(true);
  const { busy, run } = useAction();

  useEffect(() => {
    if (!seed) return;
    setServiceId(moving?.serviceId ?? services.find((s) => s.isActive)?.id ?? '');
    setStaffId(moving?.staffUserId ?? '');
    setCustomer({ name: seed.customerName ?? '', email: seed.customerEmail ?? '', phone: seed.customerPhone ?? '', notes: '' });
    setSlot(null); setCustom(''); setNotify(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset when opened
  }, [seed, moving]);

  const service = services.find((s) => s.id === serviceId);
  useEffect(() => {
    if (!seed || !service) { setSlots(null); return; }
    setSlots(null); setSlot(null);
    const q = `serviceId=${service.id}&from=${date}&days=1${staffId ? `&staffUserId=${staffId}` : ''}`;
    void api<{ slots: Slot[] }>(`/api/ops/availability?${q}`).then((r) => setSlots(r.slots)).catch(() => setSlots([]));
  }, [seed, service, date, staffId]);

  const startsAt = custom ? zonedIso(date, custom, tz) : slot?.startsAt;
  const save = async () => {
    if (!startsAt) return;
    if (moving) {
      const ok = await run(() => api(`/api/ops/bookings/${moving.id}`, { method: 'PATCH', body: { action: 'reschedule', startsAt, staffUserId: (slot?.staffUserId ?? staffId) || null, notifyCustomer: notify } }), 'Booking moved');
      if (ok) onDone();
      return;
    }
    const ok = await run(() => api('/api/ops/bookings', {
      method: 'POST', idempotent: true,
      body: {
        serviceId: service?.id, startsAt, staffUserId: (slot?.staffUserId ?? staffId) || null, leadId: seed?.leadId, quoteId: seed?.quoteId,
        customerName: customer.name || undefined, customerEmail: customer.email || null, customerPhone: customer.phone || null, notes: customer.notes || null, notifyCustomer: notify,
      },
    }), 'Booked');
    if (ok) onDone();
  };

  return (
    <Dialog open={Boolean(seed)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{moving ? `Move ${moving.customerName}’s booking` : 'New booking'}</DialogTitle>
          <DialogDescription>Times are in {tz}. Two bookings can never take the same calendar slot.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          {!moving ? (
            <Field label="Service" className="col-span-2">
              <NativeSelect value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
                {services.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.durationMinutes} min)</option>)}
              </NativeSelect>
            </Field>
          ) : null}
          <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="With">
            <NativeSelect value={staffId} onChange={(e) => setStaffId(e.target.value)}>
              <option value="">Anyone / shared calendar</option>
              {staff.map((s) => <option key={s.userId} value={s.userId}>{s.name}</option>)}
            </NativeSelect>
          </Field>
        </div>
        <div>
          <p className="text-xs font-semibold text-slate-600 mb-1.5">Open times</p>
          {!service ? <p className="text-sm text-slate-500">Add a service in Settings first.</p> : !slots ? <Loader2 className="h-4 w-4 animate-spin" /> : slots.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing open that day. Set working hours in Settings, or pick a time yourself below.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {slots.map((s) => (
                <button key={`${s.startsAt}-${s.staffUserId}`} onClick={() => { setSlot(s); setCustom(''); }}
                  className={`rounded-md border px-2.5 py-1 text-sm tabular-nums ${slot === s ? 'bg-slate-900 text-white border-slate-900' : 'hover:bg-slate-50'}`}>
                  {timeOnly(s.startsAt, tz)}{s.staffUserId && !staffId ? <span className="text-[10px] opacity-70"> {staff.find((x) => x.userId === s.staffUserId)?.name.split(' ')[0]}</span> : null}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2 mt-2">
            <span className="text-xs text-slate-500">Or a specific time:</span>
            <Input type="time" value={custom} onChange={(e) => { setCustom(e.target.value); setSlot(null); }} className="w-32" />
          </div>
        </div>
        {!moving ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Customer" className="col-span-2"><Input value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} /></Field>
            <Field label="Phone"><Input value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} /></Field>
            <Field label="Email (for confirmation & reminder)"><Input type="email" value={customer.email} onChange={(e) => setCustomer({ ...customer, email: e.target.value })} /></Field>
            <Field label="Notes" className="col-span-2"><Textarea rows={2} value={customer.notes} onChange={(e) => setCustomer({ ...customer, notes: e.target.value })} /></Field>
          </div>
        ) : <p className="text-sm text-slate-600">Currently {when(moving.startsAt, tz)}.</p>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />Email the customer</label>
        <Button onClick={save} disabled={busy || !startsAt || (!moving && (!service || (!customer.name && !seed?.leadId)))}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : moving ? 'Move booking' : 'Book'}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
