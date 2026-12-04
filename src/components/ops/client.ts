'use client';

/** Browser-side helpers for the Operations screens. */

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

let businessOverride: string | null = null;
/** Platform staff viewing a named business: every call carries it. */
export function setOpsBusiness(id: string | null) {
  businessOverride = id;
}

export async function api<T = Record<string, unknown>>(
  path: string,
  opts: { method?: string; body?: unknown; idempotent?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.idempotent) headers['idempotency-key'] = `ui-${crypto.randomUUID()}`;
  if (businessOverride) headers['x-business-id'] = businessOverride;
  const res = await fetch(path, { method: opts.method ?? 'GET', headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(json.error ?? `Request failed (${res.status})`, res.status, json.code);
  return json as T;
}

export const rand = (cents: number | null | undefined, currency = 'ZAR') =>
  cents == null ? '—' : `${currency === 'ZAR' ? 'R' : `${currency} `}${(cents / 100).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const when = (iso: string | null | undefined, timeZone = 'Africa/Johannesburg') =>
  iso ? new Intl.DateTimeFormat('en-ZA', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) : '—';

export const timeOnly = (iso: string, timeZone = 'Africa/Johannesburg') =>
  new Intl.DateTimeFormat('en-ZA', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

export const dayLabel = (iso: string, timeZone = 'Africa/Johannesburg') =>
  new Intl.DateTimeFormat('en-ZA', { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso));

/** YYYY-MM-DD for "today" in a zone. */
export function todayIn(timeZone = 'Africa/Johannesburg') {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** A wall time in the business's zone as an ISO instant (handles the offset, including DST zones). */
export function zonedIso(date: string, hhmm: string, timeZone: string) {
  const [h, m] = hhmm.split(':').map(Number);
  const [y, mo, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, m);
  const offset = (instant: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - instant;
  };
  let t = guess - offset(guess);
  t = guess - offset(t);
  return new Date(t).toISOString();
}

export const minutesToHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const hhmmToMinutes = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + (m || 0);
};

export const LEAD_STAGES = [
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'quoted', label: 'Quoted' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
] as const;

export const NEXT_STAGES: Record<string, string[]> = {
  new: ['contacted', 'quoted', 'won', 'lost'],
  contacted: ['quoted', 'won', 'lost'],
  quoted: ['contacted', 'won', 'lost'],
  won: ['contacted'],
  lost: ['contacted'],
};

export const QUOTE_BADGE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700',
  sent: 'bg-blue-100 text-blue-800',
  viewed: 'bg-indigo-100 text-indigo-800',
  accepted: 'bg-emerald-100 text-emerald-800',
  declined: 'bg-rose-100 text-rose-800',
  expired: 'bg-amber-100 text-amber-800',
  superseded: 'bg-slate-100 text-slate-500 line-through',
  confirmed: 'bg-emerald-100 text-emerald-800',
  cancelled: 'bg-rose-100 text-rose-800',
  completed: 'bg-slate-200 text-slate-700',
  no_show: 'bg-amber-100 text-amber-800',
};

/** Same arithmetic as the server (src/lib/ops/quotes.ts computeTotals), for the live preview only. */
export function previewTotals(items: Array<{ quantity: number; unitPriceCents: number | null; discountPercent: number }>, vat: { registered: boolean; rateBps: number }) {
  let subtotal = 0;
  let discount = 0;
  for (const i of items) {
    if (i.unitPriceCents == null) continue;
    const gross = Math.round((Math.round(i.quantity * 1000) * i.unitPriceCents) / 1000);
    subtotal += gross;
    discount += Math.round((gross * Math.round(i.discountPercent * 100)) / 10000);
  }
  const net = subtotal - discount;
  const vatCents = vat.registered ? Math.round((net * vat.rateBps) / 10000) : 0;
  return { subtotal, discount, vat: vatCents, total: net + vatCents };
}

export interface Service { id: string; name: string; description: string | null; durationMinutes: number; bufferMinutes: number; priceCents: number | null; bookableOnline: boolean; isActive: boolean }
export interface StaffMember { userId: string; name: string; role: string; hours?: HoursBlock[] }
export interface HoursBlock { weekday: number; startMinute: number; endMinute: number }
export interface Settings {
  timezone: string; currency: string; vatRegistered: boolean; vatRateBps: number; vatNumber: string | null; quotePrefix: string; quoteValidDays: number;
  quoteTerms: string | null; bookingSlotMinutes: number; bookingNoticeMinutes: number; bookingHorizonDays: number; publicBookingEnabled: boolean;
  publicEnquiryEnabled: boolean; reminderHoursBefore: number; jarvisLevel: 'off' | 'observe' | 'assist' | 'execute';
}
export interface SettingsPayload { settings: Settings; services: Service[]; hours: HoursBlock[]; staff: StaffMember[]; role: string; canManage: boolean; canConfigureJarvis: boolean }
