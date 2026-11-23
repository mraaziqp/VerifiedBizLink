'use client';

import React, { useState, useEffect } from 'react';
import {
  Users,
  FileText,
  Calendar,
  Layers,
  CheckCircle2,
  Filter,
  RefreshCw,
  Plus,
  X,
  Trash2,
  ShieldCheck,
} from 'lucide-react';
import { ARPPoweredBy } from './arp-powered-by';
import type { Lead, Quote, Booking, EcosystemDashboardOverview } from '@/lib/arp/types';

export function ARPEcosystemDashboard() {
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'overview' | 'leads' | 'quotes' | 'bookings'>('overview');
  const [appFilter, setAppFilter] = useState<string>('all');
  const [overview, setOverview] = useState<EcosystemDashboardOverview | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [currentBusinessId, setCurrentBusinessId] = useState<string>('');
  const [handoverPinInput, setHandoverPinInput] = useState<{ [id: string]: string }>({});
  const [handoverMsg, setHandoverMsg] = useState<{ [id: string]: string }>({});

  // Modal States
  const [showLeadModal, setShowLeadModal] = useState(false);
  const [showQuoteModal, setShowQuoteModal] = useState(false);
  const [showBookingModal, setShowBookingModal] = useState(false);

  // New Lead Form State
  const [leadForm, setLeadForm] = useState({
    customerName: '',
    customerEmail: '',
    customerPhone: '',
    serviceType: '',
    description: '',
    estimatedValueRands: '1500',
  });

  // New Quote Form State
  const [quoteForm, setQuoteForm] = useState({
    clientName: '',
    clientEmail: '',
    clientPhone: '',
    clientAddress: '',
    lineItems: [{ description: 'Standard Service Retainer', quantity: 1, unitPriceRands: '1200' }],
    vatRatePercent: 15,
  });

  // New Booking Form State
  const [bookingForm, setBookingForm] = useState({
    serviceName: '',
    customerName: '',
    customerEmail: '',
    customerPhone: '',
    startDate: '',
    endDate: '',
    totalAmountRands: '1500',
    depositAmountRands: '750',
  });

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [dashRes, leadsRes, quotesRes, bookingsRes] = await Promise.all([
        fetch('/api/arp/dashboard').then((r) => r.json()),
        fetch('/api/arp/leads').then((r) => r.json()),
        fetch('/api/arp/quotes').then((r) => r.json()),
        fetch('/api/arp/bookings').then((r) => r.json()),
      ]);

      if (dashRes.businessId) setCurrentBusinessId(dashRes.businessId);
      if (dashRes.overview) setOverview(dashRes.overview);
      if (leadsRes.leads) setLeads(leadsRes.leads);
      if (quotesRes.quotes) setQuotes(quotesRes.quotes);
      if (bookingsRes.bookings) setBookings(bookingsRes.bookings);
    } catch (err) {
      console.error('Failed to load ARP ecosystem data', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleVerifyHandover = async (bookingId: string) => {
    const pin = handoverPinInput[bookingId];
    if (!pin) return;

    try {
      const res = await fetch(`/api/arp/bookings/${bookingId}/handover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      const data = await res.json();
      if (!res.ok) {
        setHandoverMsg((prev) => ({ ...prev, [bookingId]: data.error || 'Verification failed' }));
      } else {
        setHandoverMsg((prev) => ({ ...prev, [bookingId]: 'Verified successfully!' }));
        fetchData();
      }
    } catch (err: unknown) {
      setHandoverMsg((prev) => ({ ...prev, [bookingId]: (err as Error).message || 'Verification error' }));
    }
  };

  const submitCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      const res = await fetch('/api/arp/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId: currentBusinessId || undefined,
          customerName: leadForm.customerName,
          customerEmail: leadForm.customerEmail,
          customerPhone: leadForm.customerPhone,
          serviceType: leadForm.serviceType,
          description: leadForm.description,
          estimatedValueCents: Math.round(Number(leadForm.estimatedValueRands || 0) * 100),
          source: 'ecosystem_dashboard',
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create lead');

      setShowLeadModal(false);
      setActionSuccess(`Lead created for ${leadForm.customerName}`);
      setLeadForm({
        customerName: '',
        customerEmail: '',
        customerPhone: '',
        serviceType: '',
        description: '',
        estimatedValueRands: '1500',
      });
      fetchData();
    } catch (err: unknown) {
      setActionError((err as Error).message || 'Failed to create lead');
    }
  };

  const submitCreateQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      const lineItems = quoteForm.lineItems.map((item) => ({
        description: item.description,
        quantity: Number(item.quantity) || 1,
        unitPriceCents: Math.round(Number(item.unitPriceRands || 0) * 100),
      }));

      const res = await fetch('/api/arp/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client: {
            name: quoteForm.clientName,
            email: quoteForm.clientEmail,
            phone: quoteForm.clientPhone,
            address: quoteForm.clientAddress,
          },
          lineItems,
          vatRatePercent: quoteForm.vatRatePercent,
          milestones: [{ label: '100% On Delivery', percent: 100 }],
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create quote');

      setShowQuoteModal(false);
      setActionSuccess(`Quote ${data.quoteNumber} created successfully!`);
      fetchData();
    } catch (err: unknown) {
      setActionError((err as Error).message || 'Failed to create lead');
    }
  };

  const submitCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      const start = new Date(bookingForm.startDate).toISOString();
      const end = new Date(bookingForm.endDate).toISOString();

      const res = await fetch('/api/arp/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceName: bookingForm.serviceName,
          customerName: bookingForm.customerName,
          customerEmail: bookingForm.customerEmail,
          customerPhone: bookingForm.customerPhone,
          startDate: start,
          endDate: end,
          totalAmountCents: Math.round(Number(bookingForm.totalAmountRands || 0) * 100),
          depositAmountCents: Math.round(Number(bookingForm.depositAmountRands || 0) * 100),
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create booking');

      setShowBookingModal(false);
      setActionSuccess(`Booking scheduled! Handover PIN generated: ${data.verificationCode}`);
      fetchData();
    } catch (err: unknown) {
      setActionError((err as Error).message || 'Failed to create lead');
    }
  };

  const filteredLeads = leads.filter(
    (l) => appFilter === 'all' || l.originAppId === appFilter
  );

  const filteredQuotes = quotes.filter(
    (q) => appFilter === 'all' || q.originAppId === appFilter
  );

  const filteredBookings = bookings.filter(
    (b) => appFilter === 'all' || b.originAppId === appFilter
  );

  const formatZar = (cents: number) => {
    return `R ${(cents / 100).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  return (
    <div className="space-y-6">
      {/* Notifications */}
      {actionSuccess && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" /> {actionSuccess}
          </span>
          <button onClick={() => setActionSuccess(null)} className="text-emerald-500 hover:text-emerald-700">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {actionError && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-300 flex items-center justify-between">
          <span>{actionError}</span>
          <button onClick={() => setActionError(null)} className="text-rose-500 hover:text-rose-700">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header with App Status and Provenance Attribution */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              ARP Ecosystem Workspace
            </h1>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live & Synced
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Real PostgreSQL & Firestore capabilities connected across your verified business ecosystem.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <ARPPoweredBy mode="pill" />
          <button
            onClick={fetchData}
            disabled={loading}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
            title="Refresh telemetry"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Quick Action Command Strip */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => setShowLeadModal(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition"
        >
          <Plus className="w-3.5 h-3.5" /> New Lead
        </button>
        <button
          onClick={() => setShowQuoteModal(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition"
        >
          <Plus className="w-3.5 h-3.5" /> Create Quotation (15% VAT)
        </button>
        <button
          onClick={() => setShowBookingModal(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white shadow-sm transition"
        >
          <Plus className="w-3.5 h-3.5" /> Book Appointment (ShareHub PIN)
        </button>
      </div>

      {/* KPI Telemetry Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Enquiries & Leads</span>
            <Users className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white mt-2">
            {overview?.totalLeads ?? leads.length}
          </div>
          <div className="text-[11px] text-indigo-600 dark:text-indigo-400 mt-1 font-medium">
            {overview?.newLeads ?? 0} new • {overview?.leadsAwaitingFollowUp ?? 0} follow-ups
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Quotes Value (ZAR)</span>
            <FileText className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white mt-2">
            {formatZar(overview?.totalQuotedValueCents ?? quotes.reduce((acc, q) => acc + q.totalCents, 0))}
          </div>
          <div className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-1 font-medium">
            {overview?.acceptedQuotes ?? 0} accepted • {overview?.quotesAwaitingAcceptance ?? 0} pending
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Bookings & Handovers</span>
            <Calendar className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white mt-2">
            {overview?.upcomingBookings ?? bookings.length}
          </div>
          <div className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 font-medium">
            {overview?.pendingHandoverCount ?? 0} awaiting PIN handover
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Connected Apps</span>
            <Layers className="w-4 h-4 text-blue-500" />
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white mt-2">
            {Object.keys(overview?.byApp ?? {}).length || 1}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Federated across ARP ecosystem
          </div>
        </div>
      </div>

      {/* Tabs and Application Filter Command Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          {(['overview', 'leads', 'quotes', 'bookings'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold capitalize transition ${
                activeTab === tab
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <Filter className="w-3.5 h-3.5 text-slate-400" />
          <span className="text-xs text-slate-500">Filter app:</span>
          <select
            value={appFilter}
            onChange={(e) => setAppFilter(e.target.value)}
            className="text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          >
            <option value="all">All Ecosystem Apps</option>
            <option value="verifiedbizlink">VerifiedBizLink</option>
            <option value="sharehub">ShareHub</option>
            <option value="hustlestudio">Hustle Studio</option>
            <option value="spark-spanner">Spark & Spanner</option>
            <option value="consolidated-hub">Consolidated Hub</option>
          </select>
        </div>
      </div>

      {/* Panel: Overview */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Recent Leads Preview */}
          <div className="p-5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-indigo-500" /> Recent Leads
              </h2>
              <ARPPoweredBy capability="leads" mode="compact" />
            </div>
            <div className="space-y-3">
              {filteredLeads.slice(0, 4).map((l) => (
                <div key={l.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800/80 text-xs">
                  <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-white">
                    <span>{l.customerName}</span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                      {l.status}
                    </span>
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-1 truncate">{l.description || l.serviceType || 'No details'}</div>
                  <div className="text-[10px] text-slate-400 mt-1.5 flex items-center justify-between">
                    <span>App: {l.originAppId}</span>
                    <span className="font-mono">{formatZar(l.estimatedValueCents || 0)}</span>
                  </div>
                </div>
              ))}
              {filteredLeads.length === 0 && (
                <div className="text-center py-6 text-xs text-slate-400">No leads recorded yet.</div>
              )}
            </div>
          </div>

          {/* Recent Quotes Preview */}
          <div className="p-5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-emerald-500" /> Recent Quotations
              </h2>
              <ARPPoweredBy capability="quotes" mode="compact" />
            </div>
            <div className="space-y-3">
              {filteredQuotes.slice(0, 4).map((q) => (
                <div key={q.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800/80 text-xs">
                  <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-white">
                    <span>{q.quoteNumber} — {q.client.name}</span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                      {q.status}
                    </span>
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-1">
                    {q.lineItems.length} item(s) • Total (incl. 15% VAT): <span className="font-mono font-semibold">{formatZar(q.totalCents)}</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1.5">
                    Valid until: {new Date(q.validUntil).toLocaleDateString('en-ZA')}
                  </div>
                </div>
              ))}
              {filteredQuotes.length === 0 && (
                <div className="text-center py-6 text-xs text-slate-400">No quotes generated yet.</div>
              )}
            </div>
          </div>

          {/* Upcoming Bookings Preview */}
          <div className="p-5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Calendar className="w-4 h-4 text-amber-500" /> Upcoming Bookings
              </h2>
              <ARPPoweredBy capability="bookings" mode="compact" />
            </div>
            <div className="space-y-3">
              {filteredBookings.slice(0, 4).map((b) => (
                <div key={b.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800/80 text-xs">
                  <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-white">
                    <span>{b.serviceName}</span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                      {b.status}
                    </span>
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-1">
                    Customer: {b.customerName} • {new Date(b.startDate).toLocaleDateString('en-ZA')}
                  </div>
                  <div className="mt-2 pt-2 border-t border-slate-200/50 dark:border-slate-700/50 flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Handover PIN:</span>
                    <span className="font-mono font-bold tracking-widest text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950 px-2 py-0.5 rounded">
                      {b.verificationCode}
                    </span>
                  </div>
                </div>
              ))}
              {filteredBookings.length === 0 && (
                <div className="text-center py-6 text-xs text-slate-400">No bookings scheduled yet.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Panel: Leads */}
      {activeTab === 'leads' && (
        <div className="p-5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Business Leads & Enquiries</h2>
              <p className="text-xs text-slate-500">Pipeline derived from Hustle Studio CRM.</p>
            </div>
            <ARPPoweredBy capability="leads" mode="extended" />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase text-[10px]">
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Service</th>
                  <th className="py-2.5 px-3">Origin App</th>
                  <th className="py-2.5 px-3">Est. Value</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredLeads.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">
                      {l.customerName}
                      <div className="text-[11px] font-normal text-slate-400">{l.customerEmail}</div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{l.serviceType || 'General'}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-500">{l.originAppId}</td>
                    <td className="py-2.5 px-3 font-mono font-medium">{formatZar(l.estimatedValueCents || 0)}</td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                        {l.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-400">{new Date(l.createdAt).toLocaleDateString('en-ZA')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Panel: Quotes */}
      {activeTab === 'quotes' && (
        <div className="p-5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Quotations & Estimates</h2>
              <p className="text-xs text-slate-500">15% South African VAT calculation engine from Hustle Studio.</p>
            </div>
            <ARPPoweredBy capability="quotes" mode="extended" />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase text-[10px]">
                  <th className="py-2.5 px-3">Quote #</th>
                  <th className="py-2.5 px-3">Client</th>
                  <th className="py-2.5 px-3">Subtotal</th>
                  <th className="py-2.5 px-3">15% VAT</th>
                  <th className="py-2.5 px-3">Total (ZAR)</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Valid Until</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredQuotes.map((q) => (
                  <tr key={q.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 dark:text-white">{q.quoteNumber}</td>
                    <td className="py-2.5 px-3 text-slate-700 dark:text-slate-200">{q.client.name}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-500">{formatZar(q.subtotalCents)}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-500">{formatZar(q.vatAmountCents)}</td>
                    <td className="py-2.5 px-3 font-mono font-bold text-emerald-600 dark:text-emerald-400">{formatZar(q.totalCents)}</td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                        {q.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-400">{new Date(q.validUntil).toLocaleDateString('en-ZA')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Panel: Bookings */}
      {activeTab === 'bookings' && (
        <div className="p-5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Appointments & Bookings</h2>
              <p className="text-xs text-slate-500">Scheduling & Handover PIN Verification engine from ShareHub.</p>
            </div>
            <ARPPoweredBy capability="bookings" mode="extended" />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase text-[10px]">
                  <th className="py-2.5 px-3">Service & Customer</th>
                  <th className="py-2.5 px-3">Schedule</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Handover PIN</th>
                  <th className="py-2.5 px-3">Verify Arrival</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredBookings.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">
                      {b.serviceName}
                      <div className="text-[11px] font-normal text-slate-400">{b.customerName} ({b.customerEmail})</div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                      {new Date(b.startDate).toLocaleDateString('en-ZA')} {new Date(b.startDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                        {b.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold tracking-widest text-indigo-600 dark:text-indigo-400">
                      {b.verificationCode}
                    </td>
                    <td className="py-2.5 px-3">
                      {b.status === 'confirmed' || b.status === 'pending_handover' ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            maxLength={8}
                            placeholder="Enter PIN"
                            value={handoverPinInput[b.id] || ''}
                            onChange={(e) => setHandoverPinInput({ ...handoverPinInput, [b.id]: e.target.value })}
                            className="w-24 px-2 py-1 text-xs font-mono uppercase rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                          <button
                            onClick={() => handleVerifyHandover(b.id)}
                            className="px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold transition"
                          >
                            Verify
                          </button>
                          {handoverMsg[b.id] && (
                            <span className="text-[10px] text-slate-500">{handoverMsg[b.id]}</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Handover complete
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL 1: Create Lead */}
      {showLeadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Record New Lead</h3>
                <p className="text-xs text-slate-500">Powered by Hustle Studio CRM Engine</p>
              </div>
              <button onClick={() => setShowLeadModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={submitCreateLead} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Customer Name *</label>
                <input
                  type="text"
                  required
                  value={leadForm.customerName}
                  onChange={(e) => setLeadForm({ ...leadForm, customerName: e.target.value })}
                  placeholder="e.g. Sipho Sithole"
                  className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Customer Email *</label>
                <input
                  type="email"
                  required
                  value={leadForm.customerEmail}
                  onChange={(e) => setLeadForm({ ...leadForm, customerEmail: e.target.value })}
                  placeholder="sipho@example.co.za"
                  className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Customer Phone</label>
                <input
                  type="tel"
                  value={leadForm.customerPhone}
                  onChange={(e) => setLeadForm({ ...leadForm, customerPhone: e.target.value })}
                  placeholder="+27 82 123 4567"
                  className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Service Category</label>
                  <input
                    type="text"
                    value={leadForm.serviceType}
                    onChange={(e) => setLeadForm({ ...leadForm, serviceType: e.target.value })}
                    placeholder="e.g. Consulting"
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Est. Value (Rands)</label>
                  <input
                    type="number"
                    value={leadForm.estimatedValueRands}
                    onChange={(e) => setLeadForm({ ...leadForm, estimatedValueRands: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Project / Enquiry Details</label>
                <textarea
                  rows={2}
                  value={leadForm.description}
                  onChange={(e) => setLeadForm({ ...leadForm, description: e.target.value })}
                  placeholder="Requirements, urgency, timeline..."
                  className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowLeadModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition"
                >
                  Save Lead
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Create Quote */}
      {showQuoteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Create Quotation (15% VAT)</h3>
                <p className="text-xs text-slate-500">Powered by Hustle Studio Invoicing & PDF Engine</p>
              </div>
              <button onClick={() => setShowQuoteModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={submitCreateQuote} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Client Name *</label>
                  <input
                    type="text"
                    required
                    value={quoteForm.clientName}
                    onChange={(e) => setQuoteForm({ ...quoteForm, clientName: e.target.value })}
                    placeholder="Acme Corp"
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Client Email *</label>
                  <input
                    type="email"
                    required
                    value={quoteForm.clientEmail}
                    onChange={(e) => setQuoteForm({ ...quoteForm, clientEmail: e.target.value })}
                    placeholder="finance@acme.co.za"
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">Line Items</label>
                  <button
                    type="button"
                    onClick={() =>
                      setQuoteForm({
                        ...quoteForm,
                        lineItems: [...quoteForm.lineItems, { description: '', quantity: 1, unitPriceRands: '0' }],
                      })
                    }
                    className="text-xs text-emerald-600 hover:text-emerald-700 font-medium"
                  >
                    + Add Item
                  </button>
                </div>

                <div className="space-y-2">
                  {quoteForm.lineItems.map((item, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        required
                        placeholder="Description"
                        value={item.description}
                        onChange={(e) => {
                          const updated = [...quoteForm.lineItems];
                          updated[idx].description = e.target.value;
                          setQuoteForm({ ...quoteForm, lineItems: updated });
                        }}
                        className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none"
                      />
                      <input
                        type="number"
                        min="1"
                        placeholder="Qty"
                        value={item.quantity}
                        onChange={(e) => {
                          const updated = [...quoteForm.lineItems];
                          updated[idx].quantity = Number(e.target.value) || 1;
                          setQuoteForm({ ...quoteForm, lineItems: updated });
                        }}
                        className="w-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none"
                      />
                      <input
                        type="number"
                        min="0"
                        placeholder="Price (R)"
                        value={item.unitPriceRands}
                        onChange={(e) => {
                          const updated = [...quoteForm.lineItems];
                          updated[idx].unitPriceRands = e.target.value;
                          setQuoteForm({ ...quoteForm, lineItems: updated });
                        }}
                        className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none"
                      />
                      {quoteForm.lineItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const updated = quoteForm.lineItems.filter((_, i) => i !== idx);
                            setQuoteForm({ ...quoteForm, lineItems: updated });
                          }}
                          className="text-slate-400 hover:text-rose-500 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* VAT & Total Summary */}
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 text-xs space-y-1 font-mono">
                {(() => {
                  const subtotal = quoteForm.lineItems.reduce(
                    (acc, item) => acc + (Number(item.quantity) || 1) * (Number(item.unitPriceRands) || 0),
                    0
                  );
                  const vat = subtotal * (quoteForm.vatRatePercent / 100);
                  const total = subtotal + vat;
                  return (
                    <>
                      <div className="flex justify-between text-slate-500">
                        <span>Subtotal:</span>
                        <span>R {subtotal.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between text-slate-500">
                        <span>SARS VAT (15%):</span>
                        <span>R {vat.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-1 border-t border-slate-200 dark:border-slate-700">
                        <span>Grand Total:</span>
                        <span className="text-emerald-600 dark:text-emerald-400">R {total.toFixed(2)}</span>
                      </div>
                    </>
                  );
                })()}
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowQuoteModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition"
                >
                  Issue Quote
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Create Booking */}
      {showBookingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Book Appointment</h3>
                <p className="text-xs text-slate-500">Powered by ShareHub Handover PIN Security</p>
              </div>
              <button onClick={() => setShowBookingModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={submitCreateBooking} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Service Name *</label>
                <input
                  type="text"
                  required
                  value={bookingForm.serviceName}
                  onChange={(e) => setBookingForm({ ...bookingForm, serviceName: e.target.value })}
                  placeholder="e.g. On-Site Diagnostic & Till Setup"
                  className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Customer Name *</label>
                  <input
                    type="text"
                    required
                    value={bookingForm.customerName}
                    onChange={(e) => setBookingForm({ ...bookingForm, customerName: e.target.value })}
                    placeholder="Jane Doe"
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Customer Email *</label>
                  <input
                    type="email"
                    required
                    value={bookingForm.customerEmail}
                    onChange={(e) => setBookingForm({ ...bookingForm, customerEmail: e.target.value })}
                    placeholder="jane@example.co.za"
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Start Time *</label>
                  <input
                    type="datetime-local"
                    required
                    value={bookingForm.startDate}
                    onChange={(e) => setBookingForm({ ...bookingForm, startDate: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">End Time *</label>
                  <input
                    type="datetime-local"
                    required
                    value={bookingForm.endDate}
                    onChange={(e) => setBookingForm({ ...bookingForm, endDate: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Total (Rands)</label>
                  <input
                    type="number"
                    value={bookingForm.totalAmountRands}
                    onChange={(e) => setBookingForm({ ...bookingForm, totalAmountRands: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Deposit (Rands)</label>
                  <input
                    type="number"
                    value={bookingForm.depositAmountRands}
                    onChange={(e) => setBookingForm({ ...bookingForm, depositAmountRands: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0 text-amber-600" />
                <span>Double-booking prevention is enforced. An 8-character verification PIN will be generated automatically.</span>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowBookingModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-sm transition"
                >
                  Confirm & Generate PIN
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Footer Attribution Banner */}
      <ARPPoweredBy mode="footer" />
    </div>
  );
}
