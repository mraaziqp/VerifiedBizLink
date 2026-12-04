'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Bot, CalendarDays, ClipboardList, FileText, LayoutDashboard, Loader2, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, ApiError, rand, setOpsBusiness, timeOnly, when, type SettingsPayload } from './client';
import { Empty, Pill, useAction } from './bits';
import { LeadsTab, type LeadRow } from './leads-tab';
import { QuotesTab, type QuoteDraftSeed } from './quotes-tab';
import { BookingsTab, type BookingSeed } from './bookings-tab';
import { SettingsTab } from './settings-tab';

interface Summary {
  business: string; businessId: string; timezone: string; date: string; role: string; canWrite: boolean; canManage: boolean;
  leads: { byStatus: Record<string, number>; open: number; newThisWeek: number; followupsDue: number };
  quotes: { open: number; openValueCents: number; drafts: number; expiringWithin3Days: number; acceptedLast30Days: number; acceptedValueLast30DaysCents: number; acceptanceRateLast30Days: number | null };
  bookings: { today: number; next7Days: number; todaysSchedule: Array<{ id: string; service: string; customer: string; startsAt: string }> };
  jarvis: { level: string; pendingApprovals: number };
  followupsDue: Array<{ id: string; leadId: string; dueAt: string; note: string | null; customerName: string; customerPhone: string | null }>;
}

/**
 * Business Operations: leads, quotes and bookings in one place, with Jarvis
 * as an optional helper. Every rule lives on the server; this only shows
 * what the server allows and asks it to do things.
 */
export function OperationsApp() {
  const params = useSearchParams();
  const [tab, setTab] = useState(params.get('tab') ?? 'today');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [setup, setSetup] = useState<SettingsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quoteSeed, setQuoteSeed] = useState<QuoteDraftSeed | null>(null);
  const [bookingSeed, setBookingSeed] = useState<BookingSeed | null>(null);
  const [openLead, setOpenLead] = useState<string | null>(null);

  const load = useCallback(async () => {
    setOpsBusiness(params.get('businessId'));
    try {
      const [s, st] = await Promise.all([api<Summary>('/api/ops/summary'), api<SettingsPayload>('/api/ops/settings')]);
      setSummary(s);
      setSetup(st);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'Please sign in to manage your business.' : err instanceof Error ? err.message : 'Could not load.');
    }
  }, [params]);
  useEffect(() => { void load(); }, [load]);

  const clearQuoteSeed = useCallback(() => setQuoteSeed(null), []);
  const clearBookingSeed = useCallback(() => setBookingSeed(null), []);

  if (error) {
    return (
      <div className="max-w-xl mx-auto py-20 text-center space-y-4">
        <p className="text-slate-700">{error}</p>
        <Button asChild><Link href="/login?from=/business/operations">Sign in</Link></Button>
      </div>
    );
  }
  if (!summary || !setup) return <div className="py-32 text-center"><Loader2 className="h-6 w-6 animate-spin inline" /></div>;

  const tz = summary.timezone;
  const quoteFor = (lead: LeadRow) => { setQuoteSeed({ leadId: lead.id, customerName: lead.customerName, customerEmail: lead.customerEmail, customerPhone: lead.customerPhone }); setTab('quotes'); };
  const bookFor = (lead: LeadRow) => { setBookingSeed({ leadId: lead.id, customerName: lead.customerName, customerEmail: lead.customerEmail, customerPhone: lead.customerPhone }); setTab('bookings'); };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">Operations</p>
          <h1 className="text-2xl font-bold text-slate-900">{summary.business}</h1>
        </div>
        {summary.role === 'viewer' ? <span className="rounded-md bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">Read-only (platform staff)</span> : null}
      </header>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex flex-wrap h-auto">
          <TabsTrigger value="today"><LayoutDashboard className="h-4 w-4 mr-1.5" />Today</TabsTrigger>
          <TabsTrigger value="leads"><ClipboardList className="h-4 w-4 mr-1.5" />Leads{summary.leads.followupsDue ? <span className="ml-1.5 rounded-full bg-rose-600 px-1.5 text-[10px] text-white">{summary.leads.followupsDue}</span> : null}</TabsTrigger>
          <TabsTrigger value="quotes"><FileText className="h-4 w-4 mr-1.5" />Quotes</TabsTrigger>
          <TabsTrigger value="bookings"><CalendarDays className="h-4 w-4 mr-1.5" />Bookings</TabsTrigger>
          <TabsTrigger value="jarvis"><Bot className="h-4 w-4 mr-1.5" />Jarvis{summary.jarvis.pendingApprovals ? <span className="ml-1.5 rounded-full bg-amber-500 px-1.5 text-[10px] text-white">{summary.jarvis.pendingApprovals}</span> : null}</TabsTrigger>
          <TabsTrigger value="settings"><Settings2 className="h-4 w-4 mr-1.5" />Settings</TabsTrigger>
        </TabsList>

        <TabsContent value="today" className="space-y-6 pt-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Open leads" value={summary.leads.open} sub={`${summary.leads.newThisWeek} new this week`} onClick={() => setTab('leads')} />
            <Stat label="Follow-ups due" value={summary.leads.followupsDue} warn={summary.leads.followupsDue > 0} onClick={() => setTab('leads')} />
            <Stat label="Quotes awaiting answer" value={summary.quotes.open} sub={`${rand(summary.quotes.openValueCents)}${summary.quotes.expiringWithin3Days ? ` · ${summary.quotes.expiringWithin3Days} expiring` : ''}`} onClick={() => setTab('quotes')} />
            <Stat label="Won in 30 days" value={rand(summary.quotes.acceptedValueLast30DaysCents)} sub={summary.quotes.acceptanceRateLast30Days == null ? 'No decisions yet' : `${summary.quotes.acceptanceRateLast30Days}% of quotes accepted`} />
          </div>
          {setup.services.length === 0 && setup.canManage ? (
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
              Start by adding your services and working hours in <button className="underline font-semibold" onClick={() => setTab('settings')}>Settings</button>. Quotes are priced from your services, and customers can book them online if you allow it.
            </div>
          ) : null}
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-xl border bg-white p-4">
              <h3 className="font-bold mb-3">Today’s bookings ({summary.bookings.today})</h3>
              {summary.bookings.todaysSchedule.length === 0 ? <p className="text-sm text-slate-500">Nothing booked today. {summary.bookings.next7Days} in the next 7 days.</p> : (
                <ul className="space-y-2 text-sm">
                  {summary.bookings.todaysSchedule.map((b) => <li key={b.id} className="flex gap-3"><span className="font-semibold tabular-nums w-12">{timeOnly(b.startsAt, tz)}</span><span>{b.customer} · {b.service}</span></li>)}
                </ul>
              )}
            </section>
            <section className="rounded-xl border bg-white p-4">
              <h3 className="font-bold mb-3">Follow up</h3>
              {summary.followupsDue.length === 0 ? <p className="text-sm text-slate-500">Nobody waiting on you.</p> : (
                <ul className="space-y-2 text-sm">
                  {summary.followupsDue.map((f) => (
                    <li key={f.id}>
                      <button className="text-left hover:underline" onClick={() => { setOpenLead(f.leadId); setTab('leads'); }}>
                        <span className="font-semibold">{f.customerName}</span>{f.customerPhone ? ` · ${f.customerPhone}` : ''}
                        <span className="block text-xs text-rose-700">Due {when(f.dueAt, tz)}{f.note ? ` — ${f.note}` : ''}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </TabsContent>

        <TabsContent value="leads" className="pt-4">
          <LeadsTab staff={setup.staff} canWrite={summary.canWrite} timezone={tz} onQuote={quoteFor} onBook={bookFor} openLeadId={openLead} />
        </TabsContent>
        <TabsContent value="quotes" className="pt-4">
          <QuotesTab settings={setup.settings} services={setup.services} canWrite={['owner', 'manager'].includes(summary.role)} seed={quoteSeed} onSeedUsed={clearQuoteSeed} />
        </TabsContent>
        <TabsContent value="bookings" className="pt-4">
          <BookingsTab settings={setup.settings} services={setup.services} staff={setup.staff} canWrite={summary.canWrite} seed={bookingSeed} onSeedUsed={clearBookingSeed} />
        </TabsContent>
        <TabsContent value="jarvis" className="pt-4">
          <JarvisTab timezone={tz} level={setup.settings.jarvisLevel} canSeeAudit={setup.canManage} onChanged={load} goSettings={() => setTab('settings')} />
        </TabsContent>
        <TabsContent value="settings" className="pt-4">
          <SettingsTab data={setup} businessId={summary.businessId} onChanged={load} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Stat({ label, value, sub, warn, onClick }: { label: string; value: string | number; sub?: string; warn?: boolean; onClick?: () => void }) {
  return (
    <button onClick={onClick} disabled={!onClick} className="text-left rounded-xl border bg-white p-4 hover:border-slate-400 disabled:hover:border-slate-200 transition">
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className={`text-2xl font-bold mt-1 ${warn ? 'text-rose-600' : 'text-slate-900'}`}>{value}</p>
      {sub ? <p className="text-xs text-slate-500 mt-0.5">{sub}</p> : null}
    </button>
  );
}

interface JarvisRequest { id: string; tool: string; summary: string; reasons: string[]; status: string; error: string | null; createdAt: string; expiresAt: string; decidedAt: string | null }
interface AuditEntry { id: number; actorType: string; actor: string; action: string; entityType: string; at: string }

function JarvisTab({ timezone, level, canSeeAudit, onChanged, goSettings }: { timezone: string; level: string; canSeeAudit: boolean; onChanged: () => void; goSettings: () => void }) {
  const [requests, setRequests] = useState<JarvisRequest[] | null>(null);
  const [canApprove, setCanApprove] = useState(false);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const { busy, run } = useAction();

  const load = useCallback(async () => {
    const r = await run(() => api<{ requests: JarvisRequest[]; canApprove: boolean }>('/api/ops/jarvis-requests'));
    if (r) { setRequests(r.requests); setCanApprove(r.canApprove); }
    if (canSeeAudit) {
      const a = await api<{ entries: AuditEntry[] }>('/api/ops/audit?limit=60').catch(() => null);
      if (a) setAudit(a.entries);
    }
  }, [run, canSeeAudit]);
  useEffect(() => { void load(); }, [load]);

  const decide = async (id: string, decision: 'approve' | 'reject') => {
    const res = await run(() => api<{ request: JarvisRequest }>(`/api/ops/jarvis-requests/${id}`, { method: 'POST', body: { decision } }));
    if (res) {
      await load(); onChanged();
    }
  };

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-600">
        Jarvis is {level === 'off' ? <strong>off</strong> : <>set to <strong>{level}</strong></>} for this business. <button className="underline" onClick={goSettings}>Change</button>
      </p>
      <section className="space-y-2">
        <h3 className="font-bold">Waiting for your approval</h3>
        {!requests ? <Loader2 className="h-4 w-4 animate-spin" /> : requests.filter((r) => r.status === 'pending').length === 0 ? <Empty>Nothing waiting.</Empty> : (
          requests.filter((r) => r.status === 'pending').map((r) => (
            <div key={r.id} className="rounded-xl border bg-white p-4 space-y-2">
              <p className="font-semibold">{r.summary}</p>
              <ul className="text-xs text-amber-800 list-disc pl-4">{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
              <p className="text-xs text-slate-500">Asked {when(r.createdAt, timezone)} · expires {when(r.expiresAt, timezone)}</p>
              {canApprove ? (
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy} onClick={() => decide(r.id, 'approve')}>Approve</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => decide(r.id, 'reject')}>Reject</Button>
                </div>
              ) : <p className="text-xs text-slate-500">The owner or a manager can approve this.</p>}
            </div>
          ))
        )}
      </section>
      {requests && requests.some((r) => r.status !== 'pending') ? (
        <section className="space-y-1">
          <h3 className="font-bold">Earlier requests</h3>
          {requests.filter((r) => r.status !== 'pending').slice(0, 20).map((r) => (
            <div key={r.id} className="flex items-center justify-between text-sm border-b border-slate-100 py-1.5">
              <span>{r.summary}{r.error ? <span className="block text-xs text-rose-700">{r.error}</span> : null}</span>
              <Pill status={r.status === 'approved' ? 'accepted' : r.status === 'rejected' || r.status === 'failed' ? 'declined' : 'expired'}>{r.status}</Pill>
            </div>
          ))}
        </section>
      ) : null}
      {canSeeAudit && audit.length ? (
        <section className="space-y-1">
          <h3 className="font-bold">Activity log</h3>
          <div className="rounded-xl border bg-white divide-y divide-slate-100 text-sm">
            {audit.map((a) => (
              <div key={a.id} className="flex flex-wrap gap-2 px-3 py-1.5">
                <span className="w-32 text-slate-500 tabular-nums">{when(a.at, timezone)}</span>
                <span className={`w-20 text-xs font-semibold uppercase ${a.actorType === 'jarvis' ? 'text-violet-700' : a.actorType === 'customer' ? 'text-blue-700' : 'text-slate-500'}`}>{a.actorType}</span>
                <span className="flex-1">{a.actor}: {a.action.replace('.', ' ').replace(/_/g, ' ')}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
