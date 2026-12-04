'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarPlus, FileText, Loader2, Phone, Mail, Plus, Search, StickyNote, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { api, rand, when, zonedIso, LEAD_STAGES, NEXT_STAGES, type StaffMember } from './client';
import { Field, NativeSelect, Pill, Empty, useAction } from './bits';

export interface LeadRow {
  id: string; customerName: string; customerEmail: string | null; customerPhone: string | null; source: string; serviceInterest: string | null;
  message: string | null; estimatedValueCents: number | null; status: string; lostReason: string | null; assignedUserId: string | null;
  nextFollowupAt: string | null; createdAt: string;
}
interface LeadDetail extends LeadRow {
  timeline: Array<{ id: string; kind: string; body: string | null; meta: Record<string, unknown>; actor: string; at: string }>;
  followups: Array<{ id: string; dueAt: string; note: string | null; doneAt: string | null }>;
  quotes: Array<{ id: string; number: string; status: string; totalCents: number }>;
  bookings: Array<{ id: string; serviceName: string; startsAt: string; status: string }>;
}

const SOURCES = ['manual', 'phone', 'walk_in', 'referral', 'social', 'website', 'profile', 'other'];

function timelineText(t: LeadDetail['timeline'][number]) {
  const m = t.meta as Record<string, string>;
  switch (t.kind) {
    case 'created': return `Lead created (${m.source ?? 'manual'})`;
    case 'status': return `Moved ${m.from} → ${m.to}`;
    case 'note': return 'Note';
    case 'assigned': return 'Reassigned';
    case 'followup_scheduled': return `Follow-up set for ${when(m.dueAt)}`;
    case 'followup_done': return 'Follow-up done';
    case 'quote_created': return `Quote ${m.number} drafted (${rand(Number(m.totalCents))})`;
    case 'quote_sent': return `Quote ${m.number} sent${m.to ? ` to ${m.to}` : ''}`;
    case 'quote_viewed': return 'Customer opened the quote';
    case 'quote_accepted': return `Quote ${m.number} accepted by ${m.by}`;
    case 'quote_declined': return `Quote ${m.number} declined by ${m.by}`;
    case 'quote_revised': return `Quote ${m.number} revised (rev ${m.revision})`;
    case 'booking_created': return `Booked ${m.service} for ${when(m.startsAt)}`;
    case 'booking_rescheduled': return `Booking moved to ${when(m.to)}`;
    case 'booking_cancelled': return 'Booking cancelled';
    default: return t.kind.replace(/_/g, ' ');
  }
}

export function LeadsTab({ staff, canWrite, timezone, onQuote, onBook, openLeadId }: {
  staff: StaffMember[]; canWrite: boolean; timezone: string;
  onQuote: (lead: LeadRow) => void; onBook: (lead: LeadRow) => void; openLeadId?: string | null;
}) {
  const [leads, setLeads] = useState<LeadRow[] | null>(null);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(openLeadId ?? null);
  const { run } = useAction();

  const load = useCallback(async () => {
    const q = query.trim() ? `?query=${encodeURIComponent(query.trim())}&limit=200` : '?limit=200';
    const res = await run(() => api<{ leads: LeadRow[] }>(`/api/ops/leads${q}`));
    if (res) setLeads(res.leads);
  }, [query, run]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (openLeadId) setOpenId(openLeadId); }, [openLeadId]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <form className="relative flex-1 min-w-[220px]" onSubmit={(e) => { e.preventDefault(); void load(); }}>
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, email, phone or service" className="pl-9" />
        </form>
        {canWrite ? <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4 mr-1" />New lead</Button> : null}
      </div>

      {!leads ? <div className="py-10 text-center"><Loader2 className="h-5 w-5 animate-spin inline" /></div> : leads.length === 0 ? (
        <Empty>No leads yet. Enquiries from your profile land here, or add one yourself.</Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-5">
          {LEAD_STAGES.map((stage) => {
            const items = leads.filter((l) => l.status === stage.key);
            return (
              <div key={stage.key} className="rounded-xl bg-slate-50 border border-slate-200 p-2 min-h-[120px]">
                <div className="flex items-center justify-between px-1 pb-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600">{stage.label}</span>
                  <span className="text-xs text-slate-500">{items.length}</span>
                </div>
                <div className="space-y-2">
                  {items.map((l) => {
                    const overdue = l.nextFollowupAt && new Date(l.nextFollowupAt) <= new Date();
                    return (
                      <button key={l.id} onClick={() => setOpenId(l.id)} className="w-full text-left rounded-lg bg-white border border-slate-200 p-2.5 hover:border-slate-400 transition">
                        <p className="font-semibold text-sm truncate">{l.customerName}</p>
                        {l.serviceInterest ? <p className="text-xs text-slate-600 truncate">{l.serviceInterest}</p> : null}
                        <div className="flex items-center justify-between mt-1 text-[11px] text-slate-500">
                          <span>{l.estimatedValueCents ? rand(l.estimatedValueCents) : l.source.replace('_', ' ')}</span>
                          {l.nextFollowupAt ? <span className={overdue ? 'text-rose-600 font-semibold' : ''}>↻ {when(l.nextFollowupAt, timezone)}</span> : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <NewLeadDialog open={creating} onOpenChange={setCreating} staff={staff} onCreated={(id) => { setCreating(false); void load(); setOpenId(id); }} />
      <LeadSheet leadId={openId} onClose={() => setOpenId(null)} staff={staff} canWrite={canWrite} timezone={timezone} onChanged={load} onQuote={onQuote} onBook={onBook} />
    </div>
  );
}

function NewLeadDialog({ open, onOpenChange, staff, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; staff: StaffMember[]; onCreated: (id: string) => void }) {
  const empty = { customerName: '', customerEmail: '', customerPhone: '', serviceInterest: '', message: '', estimatedValue: '', source: 'manual', assignedUserId: '' };
  const [f, setF] = useState(empty);
  const { busy, run } = useAction();
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const submit = async () => {
    const res = await run(() => api<{ lead: LeadRow }>('/api/ops/leads', {
      method: 'POST', idempotent: true,
      body: {
        customerName: f.customerName, customerEmail: f.customerEmail || null, customerPhone: f.customerPhone || null,
        serviceInterest: f.serviceInterest || null, message: f.message || null, source: f.source,
        estimatedValueCents: f.estimatedValue ? Math.round(Number(f.estimatedValue) * 100) : null, assignedUserId: f.assignedUserId || null,
      },
    }), 'Lead added');
    if (res) { setF(empty); onCreated(res.lead.id); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>New lead</DialogTitle><DialogDescription>An enquiry from a call, a walk-in, a referral or social media.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name" className="col-span-2"><Input value={f.customerName} onChange={set('customerName')} /></Field>
          <Field label="Phone"><Input value={f.customerPhone} onChange={set('customerPhone')} inputMode="tel" /></Field>
          <Field label="Email"><Input value={f.customerEmail} onChange={set('customerEmail')} type="email" /></Field>
          <Field label="Interested in"><Input value={f.serviceInterest} onChange={set('serviceInterest')} /></Field>
          <Field label="Estimated value (R)"><Input value={f.estimatedValue} onChange={set('estimatedValue')} inputMode="decimal" /></Field>
          <Field label="Source"><NativeSelect value={f.source} onChange={set('source')}>{SOURCES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</NativeSelect></Field>
          <Field label="Assigned to"><NativeSelect value={f.assignedUserId} onChange={set('assignedUserId')}><option value="">—</option>{staff.map((s) => <option key={s.userId} value={s.userId}>{s.name}</option>)}</NativeSelect></Field>
          <Field label="What they said" className="col-span-2"><Textarea value={f.message} onChange={set('message')} rows={3} /></Field>
        </div>
        <Button onClick={submit} disabled={busy || !f.customerName || (!f.customerEmail && !f.customerPhone)}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Add lead'}</Button>
      </DialogContent>
    </Dialog>
  );
}

function LeadSheet({ leadId, onClose, staff, canWrite, timezone, onChanged, onQuote, onBook }: {
  leadId: string | null; onClose: () => void; staff: StaffMember[]; canWrite: boolean; timezone: string; onChanged: () => void;
  onQuote: (lead: LeadRow) => void; onBook: (lead: LeadRow) => void;
}) {
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [note, setNote] = useState('');
  const [followAt, setFollowAt] = useState('');
  const [followNote, setFollowNote] = useState('');
  const [lostReason, setLostReason] = useState('');
  const { busy, run } = useAction();

  const load = useCallback(async () => {
    if (!leadId) return;
    const res = await run(() => api<{ lead: LeadDetail }>(`/api/ops/leads/${leadId}`));
    if (res) setLead(res.lead);
  }, [leadId, run]);
  useEffect(() => { setLead(null); void load(); }, [load]);

  const refresh = async () => { await load(); onChanged(); };
  const move = async (status: string) => {
    if (status === 'lost' && !lostReason) { setLostReason(' '); return; }
    await run(() => api(`/api/ops/leads/${leadId}`, { method: 'PATCH', body: { status, ...(status === 'lost' ? { lostReason: lostReason.trim() || null } : {}) } }), `Moved to ${status}`);
    setLostReason('');
    await refresh();
  };

  return (
    <Sheet open={Boolean(leadId)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
        {!lead ? <div className="py-20 text-center"><Loader2 className="h-5 w-5 animate-spin inline" /></div> : (
          <div className="space-y-6">
            <SheetHeader>
              <SheetTitle className="flex items-center gap-2">{lead.customerName} <Pill status={lead.status === 'won' ? 'accepted' : lead.status === 'lost' ? 'declined' : 'sent'}>{lead.status}</Pill></SheetTitle>
              <SheetDescription>From {lead.source.replace('_', ' ')} · {when(lead.createdAt, timezone)}{lead.serviceInterest ? ` · ${lead.serviceInterest}` : ''}</SheetDescription>
            </SheetHeader>

            <div className="flex flex-wrap gap-2 text-sm">
              {lead.customerPhone ? <a className="inline-flex items-center gap-1 rounded-md border px-2 py-1 hover:bg-slate-50" href={`tel:${lead.customerPhone.replace(/\s/g, '')}`}><Phone className="h-3.5 w-3.5" />{lead.customerPhone}</a> : null}
              {lead.customerPhone ? <a className="inline-flex items-center gap-1 rounded-md border px-2 py-1 hover:bg-slate-50" target="_blank" rel="noreferrer" href={`https://wa.me/${lead.customerPhone.replace(/\D/g, '').replace(/^0/, '27')}`}>WhatsApp</a> : null}
              {lead.customerEmail ? <a className="inline-flex items-center gap-1 rounded-md border px-2 py-1 hover:bg-slate-50" href={`mailto:${lead.customerEmail}`}><Mail className="h-3.5 w-3.5" />{lead.customerEmail}</a> : null}
              {lead.estimatedValueCents ? <span className="rounded-md bg-slate-100 px-2 py-1">Worth about {rand(lead.estimatedValueCents)}</span> : null}
            </div>
            {lead.message ? <p className="text-sm bg-slate-50 rounded-lg p-3 whitespace-pre-wrap">{lead.message}</p> : null}

            {canWrite ? (
              <section className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Move to</p>
                <div className="flex flex-wrap gap-2">
                  {(NEXT_STAGES[lead.status] ?? []).map((s) => (
                    <Button key={s} size="sm" variant={s === 'won' ? 'default' : 'outline'} disabled={busy} onClick={() => move(s)} className="capitalize">{s === 'contacted' && ['won', 'lost'].includes(lead.status) ? 'Reopen' : s}</Button>
                  ))}
                </div>
                {lostReason ? (
                  <div className="flex gap-2">
                    <Input autoFocus placeholder="Why was it lost? (optional)" value={lostReason.trim() ? lostReason : ''} onChange={(e) => setLostReason(e.target.value || ' ')} />
                    <Button size="sm" variant="destructive" disabled={busy} onClick={() => move('lost')}>Mark lost</Button>
                  </div>
                ) : null}
                {lead.lostReason ? <p className="text-xs text-rose-700">Lost: {lead.lostReason}</p> : null}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" variant="secondary" onClick={() => onQuote(lead)}><FileText className="h-4 w-4 mr-1" />Quote</Button>
                  <Button size="sm" variant="secondary" onClick={() => onBook(lead)}><CalendarPlus className="h-4 w-4 mr-1" />Book</Button>
                </div>
                <Field label="Assigned to">
                  <NativeSelect value={lead.assignedUserId ?? ''} disabled={busy} onChange={async (e) => {
                    await run(() => api(`/api/ops/leads/${lead.id}`, { method: 'PATCH', body: { assignedUserId: e.target.value || null } }), 'Reassigned');
                    await refresh();
                  }}><option value="">Nobody</option>{staff.map((s) => <option key={s.userId} value={s.userId}>{s.name}</option>)}</NativeSelect>
                </Field>
              </section>
            ) : null}

            <section className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Follow-ups</p>
              {lead.followups.filter((f) => !f.doneAt).map((f) => (
                <div key={f.id} className="flex items-center justify-between rounded-lg border p-2 text-sm">
                  <span className={new Date(f.dueAt) <= new Date() ? 'text-rose-700 font-semibold' : ''}>{when(f.dueAt, timezone)}{f.note ? ` — ${f.note}` : ''}</span>
                  {canWrite ? <Button size="sm" variant="ghost" disabled={busy} onClick={async () => { await run(() => api(`/api/ops/followups/${f.id}`, { method: 'POST', body: {} }), 'Done'); await refresh(); }}><CheckCircle2 className="h-4 w-4 mr-1" />Done</Button> : null}
                </div>
              ))}
              {canWrite && !['won', 'lost'].includes(lead.status) ? (
                <div className="flex flex-wrap gap-2">
                  <Input type="datetime-local" value={followAt} onChange={(e) => setFollowAt(e.target.value)} className="w-auto" />
                  <Input placeholder="What to do" value={followNote} onChange={(e) => setFollowNote(e.target.value)} className="flex-1 min-w-[140px]" />
                  <Button size="sm" disabled={busy || !followAt} onClick={async () => {
                    const [d, t] = followAt.split('T');
                    await run(() => api(`/api/ops/leads/${lead.id}/followups`, { method: 'POST', body: { dueAt: zonedIso(d, t, timezone), note: followNote || undefined } }), 'Follow-up set');
                    setFollowAt(''); setFollowNote(''); await refresh();
                  }}>Add</Button>
                </div>
              ) : null}
            </section>

            {lead.quotes.length || lead.bookings.length ? (
              <section className="space-y-1 text-sm">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Quotes & bookings</p>
                {lead.quotes.map((q) => <div key={q.id} className="flex justify-between"><span>Quote {q.number}</span><span className="flex gap-2">{rand(q.totalCents)} <Pill status={q.status} /></span></div>)}
                {lead.bookings.map((b) => <div key={b.id} className="flex justify-between"><span>{b.serviceName}</span><span className="flex gap-2">{when(b.startsAt, timezone)} <Pill status={b.status} /></span></div>)}
              </section>
            ) : null}

            <section className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Timeline</p>
              {canWrite ? (
                <div className="flex gap-2">
                  <Textarea rows={2} placeholder="Add a note" value={note} onChange={(e) => setNote(e.target.value)} />
                  <Button size="sm" disabled={busy || !note.trim()} onClick={async () => { await run(() => api(`/api/ops/leads/${lead.id}/notes`, { method: 'POST', body: { text: note } })); setNote(''); await refresh(); }}><StickyNote className="h-4 w-4" /></Button>
                </div>
              ) : null}
              <ol className="space-y-2 border-l border-slate-200 pl-4">
                {[...lead.timeline].reverse().map((t) => (
                  <li key={t.id} className="text-sm">
                    <p className="font-medium">{timelineText(t)}</p>
                    {t.body ? <p className="text-slate-700 whitespace-pre-wrap">{t.body}</p> : null}
                    <p className="text-[11px] text-slate-500">{t.actor} · {when(t.at, timezone)}</p>
                  </li>
                ))}
              </ol>
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
