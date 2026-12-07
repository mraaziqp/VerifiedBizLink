/**
 * Business Operations (leads, quotes, bookings, Jarvis tools) — end-to-end
 * tests against a real throwaway Postgres, through the actual route handlers.
 *
 * Run: npm run test:ops
 *
 * Emails are stubbed (TEST_EMAIL_STUB); every other outbound fetch fails, so
 * nothing here can reach a real customer, Jarvis or the internet.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { startDatabase, stopDatabase, sql, createMerchant, addStaff, call, key, makeRequest, type TestMerchant, type TestUser, type Handler } from '../pos-tests/harness';

process.env.TEST_EMAIL_STUB = 'true';
process.env.JARVIS_API_KEY = 'jarvis-test-key-' + crypto.randomBytes(12).toString('hex');
delete process.env.JARVIS_WEBHOOK_URL;
const jarvisHeaders = { 'x-jarvis-key': process.env.JARVIS_API_KEY };

/* eslint-disable @typescript-eslint/no-explicit-any -- route modules are loaded dynamically */
let R: Record<string, any> = {};
let A: TestMerchant;
let B: TestMerchant;
let manager: TestUser;
let cashier: TestUser;
let outsider: TestUser;
let svcCut: string; // 45 min, R250, 15 min buffer
let svcConsult: string; // 60 min, no price

const TZ = 'Africa/Johannesburg';
/** A date some days ahead in Johannesburg, and a local time on it as ISO with offset. */
const dayAhead = (n: number) => new Date(Date.now() + n * 86400000 + 2 * 3600000).toISOString().slice(0, 10);
const at = (date: string, hhmm: string) => `${date}T${hhmm}:00+02:00`;
/** The next date (>= 2 days ahead) that falls on a weekday Mon-Fri. */
function nextWeekday(minAhead = 2) {
  for (let i = minAhead; i < minAhead + 7; i++) {
    const d = dayAhead(i);
    const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (wd >= 1 && wd <= 5) return d;
  }
  throw new Error('unreachable');
}

before(async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => { throw new Error(`Blocked outbound fetch in tests: ${String(input)}`); }) as typeof fetch;
  await startDatabase();
  // Columns the operations code reads that the POS harness's businesses table lacks.
  await sql`ALTER TABLE businesses ADD COLUMN name TEXT, ADD COLUMN logo_url TEXT, ADD COLUMN phone TEXT, ADD COLUMN address TEXT, ADD COLUMN website TEXT, ADD COLUMN reg_number TEXT, ADD COLUMN vat_number TEXT`;
  const { runPendingOpsMigrations } = await import('../../src/lib/ops/schema');
  assert.deepEqual(await runPendingOpsMigrations(), [1]);

  const load = async (p: string) => import(`../../src/app/api/${p}/route`);
  R = {
    summary: await load('ops/summary'), settings: await load('ops/settings'), services: await load('ops/services'), hours: await load('ops/hours'),
    timeOff: await load('ops/time-off'), leads: await load('ops/leads'), lead: await load('ops/leads/[id]'), notes: await load('ops/leads/[id]/notes'),
    followups: await load('ops/leads/[id]/followups'), followupsDue: await load('ops/followups'), followup: await load('ops/followups/[id]'),
    quotes: await load('ops/quotes'), quote: await load('ops/quotes/[id]'), send: await load('ops/quotes/[id]/send'), revise: await load('ops/quotes/[id]/revise'),
    decision: await load('ops/quotes/[id]/decision'), bookings: await load('ops/bookings'), booking: await load('ops/bookings/[id]'),
    availability: await load('ops/availability'), audit: await load('ops/audit'), jreqs: await load('ops/jarvis-requests'), jreq: await load('ops/jarvis-requests/[id]'),
    pub: await load('public/ops/[businessId]'), enquiry: await load('public/ops/[businessId]/enquiry'), slots: await load('public/ops/[businessId]/slots'),
    book: await load('public/ops/[businessId]/book'), pubQuote: await load('public/quotes/[token]'), pubBooking: await load('public/bookings/[token]'),
    tools: await load('jarvis/tools'), cron: await load('cron/ops'),
  };

  A = await createMerchant('Alpha Salon');
  B = await createMerchant('Beta Plumbing', { vat: true });
  manager = await addStaff(A, 'manager');
  cashier = await addStaff(A, 'cashier');
  const { createUser } = await import('../pos-tests/harness');
  outsider = await createUser(`outsider-${crypto.randomBytes(3).toString('hex')}@test.local`);

  // Alpha: Mon-Fri 08:00-17:00, two services.
  const blocks = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 8 * 60, endMinute: 17 * 60 }));
  assert.equal((await call(R.hours.PUT, 'PUT', '/api/ops/hours', { user: A.owner, body: { blocks } })).status, 200);
  const cut = await call(R.services.POST, 'POST', '/api/ops/services', { user: A.owner, body: { name: 'Haircut', durationMinutes: 45, bufferMinutes: 15, priceCents: 25000 } });
  assert.equal(cut.status, 201, cut.text);
  svcCut = cut.json.service.id;
  const consult = await call(R.services.POST, 'POST', '/api/ops/services', { user: A.owner, body: { name: 'Consultation', durationMinutes: 60 } });
  svcConsult = consult.json.service.id;
});

after(async () => {
  await stopDatabase();
});

describe('tenancy and roles', () => {
  it('resolves the owner’s own business and refuses someone else’s', async () => {
    const own = await call(R.summary.GET, 'GET', '/api/ops/summary', { user: A.owner });
    assert.equal(own.status, 200, own.text);
    assert.equal(own.json.businessId, A.businessId);
    const other = await call(R.summary.GET, 'GET', '/api/ops/summary', { user: A.owner, query: { businessId: B.businessId } });
    assert.equal(other.status, 403);
    assert.equal((await call(R.summary.GET, 'GET', '/api/ops/summary', { user: outsider })).status, 403);
    assert.equal((await call(R.summary.GET, 'GET', '/api/ops/summary', {})).status, 401);
  });

  it('never returns another business’s lead, even by id', async () => {
    const lead = await call(R.leads.POST, 'POST', '/api/ops/leads', { user: B.owner, body: { customerName: 'Bea', customerPhone: '0821234567' } });
    assert.equal(lead.status, 201, lead.text);
    const peek = await call(R.lead.GET, 'GET', `/api/ops/leads/${lead.json.lead.id}`, { user: A.owner }, { id: lead.json.lead.id });
    assert.equal(peek.status, 404);
    const patch = await call(R.lead.PATCH, 'PATCH', `/api/ops/leads/${lead.json.lead.id}`, { user: A.owner, body: { status: 'lost' } }, { id: lead.json.lead.id });
    assert.equal(patch.status, 404);
    const list = await call(R.leads.GET, 'GET', '/api/ops/leads', { user: A.owner });
    assert.ok(!list.json.leads.some((l: any) => l.id === lead.json.lead.id));
  });

  it('ignores a businessId in the body', async () => {
    const res = await call(R.leads.POST, 'POST', '/api/ops/leads', { user: A.owner, body: { customerName: 'X', customerPhone: '0820000000', businessId: B.businessId } });
    assert.equal(res.status, 400, 'unknown keys are refused, so a body cannot even name a business');
  });

  it('staff work leads but cannot change settings; a cashier cannot quote', async () => {
    assert.equal((await call(R.leads.POST, 'POST', '/api/ops/leads', { user: cashier, body: { customerName: 'Walk-in', customerPhone: '0821111111', source: 'walk_in' } })).status, 201);
    assert.equal((await call(R.settings.PATCH, 'PATCH', '/api/ops/settings', { user: cashier, body: { quoteValidDays: 30 } })).status, 403);
    assert.equal((await call(R.quotes.POST, 'POST', '/api/ops/quotes', { user: cashier, body: { customerName: 'X', items: [{ serviceId: svcCut }] } })).status, 403);
    assert.equal((await call(R.settings.PATCH, 'PATCH', '/api/ops/settings', { user: manager, body: { jarvisLevel: 'execute' } })).status, 403, 'only the owner lets Jarvis in');
  });

  it('platform staff can look but not touch', async () => {
    const { createUser } = await import('../pos-tests/harness');
    const admin = await createUser(`admin-${crypto.randomBytes(3).toString('hex')}@test.local`, 'admin');
    assert.equal((await call(R.summary.GET, 'GET', '/api/ops/summary', { user: admin, query: { businessId: A.businessId } })).status, 200);
    assert.equal((await call(R.leads.POST, 'POST', '/api/ops/leads', { user: admin, query: { businessId: A.businessId }, body: { customerName: 'X', customerPhone: '0820000000' } })).status, 403);
  });
});

describe('leads', () => {
  let leadId: string;

  it('creates a lead with a timeline entry and audits it', async () => {
    const res = await call(R.leads.POST, 'POST', '/api/ops/leads', {
      user: A.owner, body: { customerName: 'Lerato M', customerEmail: 'Lerato@Example.com', serviceInterest: 'Colour', source: 'referral', estimatedValueCents: 90000 },
    });
    assert.equal(res.status, 201, res.text);
    leadId = res.json.lead.id;
    assert.equal(res.json.lead.customerEmail, 'lerato@example.com');
    assert.equal(res.json.lead.status, 'new');
    const detail = await call(R.lead.GET, 'GET', `/api/ops/leads/${leadId}`, { user: A.owner }, { id: leadId });
    assert.equal(detail.json.lead.timeline[0].kind, 'created');
    const [a] = await sql`SELECT actor_type, action FROM ops_audit_log WHERE entity_id = ${leadId}`;
    assert.deepEqual({ ...a }, { actor_type: 'user', action: 'lead.create' });
  });

  it('needs an email or a phone', async () => {
    const res = await call(R.leads.POST, 'POST', '/api/ops/leads', { user: A.owner, body: { customerName: 'Ghost' } });
    assert.equal(res.status, 400);
  });

  it('follows the pipeline and refuses impossible moves', async () => {
    const move = (status: string, extra = {}) => call(R.lead.PATCH, 'PATCH', `/api/ops/leads/${leadId}`, { user: A.owner, body: { status, ...extra } }, { id: leadId });
    assert.equal((await move('contacted')).status, 200);
    assert.equal((await move('new')).status, 409, 'cannot go back to new');
    const lost = await move('lost', { lostReason: 'Too expensive' });
    assert.equal(lost.json.lead.lostReason, 'Too expensive');
    assert.equal((await move('quoted')).status, 409, 'a lost lead must reopen first');
    assert.equal((await move('contacted')).status, 200, 'reopen');
    const detail = await call(R.lead.GET, 'GET', `/api/ops/leads/${leadId}`, { user: A.owner }, { id: leadId });
    assert.deepEqual(detail.json.lead.timeline.filter((t: any) => t.kind === 'status').map((t: any) => t.meta.to), ['contacted', 'lost', 'contacted']);
    assert.equal(detail.json.lead.lostReason, null, 'cleared on reopen');
  });

  it('notes and follow-ups; next follow-up tracks the earliest open one', async () => {
    assert.equal((await call(R.notes.POST, 'POST', `/api/ops/leads/${leadId}/notes`, { user: cashier, body: { text: 'Called, wants Saturday' } }, { id: leadId })).status, 201);
    const soon = new Date(Date.now() - 60000).toISOString();
    const later = new Date(Date.now() + 3 * 86400000).toISOString();
    const f1 = await call(R.followups.POST, 'POST', `/api/ops/leads/${leadId}/followups`, { user: A.owner, body: { dueAt: later, note: 'Send prices' } }, { id: leadId });
    const f2 = await call(R.followups.POST, 'POST', `/api/ops/leads/${leadId}/followups`, { user: A.owner, body: { dueAt: soon } }, { id: leadId });
    assert.equal(f1.status, 201, f1.text);
    let lead = (await call(R.lead.GET, 'GET', `/api/ops/leads/${leadId}`, { user: A.owner }, { id: leadId })).json.lead;
    assert.equal(lead.nextFollowupAt, new Date(soon).toISOString());
    const due = await call(R.followupsDue.GET, 'GET', '/api/ops/followups', { user: A.owner });
    assert.ok(due.json.followups.some((f: any) => f.id === f2.json.followup.id));
    assert.equal((await call(R.followup.POST, 'POST', `/api/ops/followups/${f2.json.followup.id}`, { user: A.owner, body: { outcome: 'Left a message' } }, { id: f2.json.followup.id })).status, 200);
    lead = (await call(R.lead.GET, 'GET', `/api/ops/leads/${leadId}`, { user: A.owner }, { id: leadId })).json.lead;
    assert.equal(lead.nextFollowupAt, new Date(later).toISOString());
    const search = await call(R.leads.GET, 'GET', '/api/ops/leads', { user: A.owner, query: { query: 'lerato' } });
    assert.equal(search.json.leads.length, 1);
  });

  it('an Idempotency-Key makes a retried create return the first lead', async () => {
    const k = key('lead');
    const body = { customerName: 'Retry Ray', customerPhone: '0823334444' };
    const first = await call(R.leads.POST, 'POST', '/api/ops/leads', { user: A.owner, body, headers: { 'idempotency-key': k } });
    const again = await call(R.leads.POST, 'POST', '/api/ops/leads', { user: A.owner, body, headers: { 'idempotency-key': k } });
    assert.equal(again.json.lead.id, first.json.lead.id);
    assert.equal(again.json.replayed, true);
    const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM ops_leads WHERE customer_name = 'Retry Ray'`;
    assert.equal(n, 1);
    const misuse = await call(R.quotes.POST, 'POST', '/api/ops/quotes', { user: A.owner, body: { customerName: 'X', items: [{ serviceId: svcCut }] }, headers: { 'idempotency-key': k } });
    assert.equal(misuse.status, 422);
  });
});

describe('quotes', () => {
  let leadId: string;
  let quoteId: string;

  before(async () => {
    leadId = (await call(R.leads.POST, 'POST', '/api/ops/leads', { user: A.owner, body: { customerName: 'Thabo K', customerEmail: 'thabo@example.com' } })).json.lead.id;
  });

  it('prices from the catalogue, never invents a price, and leaves VAT off for a non-VAT business', async () => {
    const noPrice = await call(R.quotes.POST, 'POST', '/api/ops/quotes', { user: A.owner, body: { leadId, items: [{ serviceId: svcConsult }] } });
    assert.equal(noPrice.status, 400);
    assert.match(noPrice.json.error, /no price/);
    const res = await call(R.quotes.POST, 'POST', '/api/ops/quotes', {
      user: A.owner, body: { leadId, items: [{ serviceId: svcCut, quantity: 2 }, { description: 'Treatment', quantity: 1.5, unitPriceCents: 3333, discountPercent: 10 }] },
    });
    assert.equal(res.status, 201, res.text);
    const q = res.json.quote;
    quoteId = q.id;
    assert.equal(q.customerName, 'Thabo K', 'taken from the lead');
    assert.equal(q.number, 'Q-0001');
    assert.equal(q.status, 'draft');
    // 2 x 25000 = 50000; 1.5 x 3333 = 4999.5 -> 5000, less 10% = 500 -> 4500
    assert.equal(q.subtotalCents, 55000);
    assert.equal(q.discountCents, 500);
    assert.equal(q.vatCents, 0);
    assert.equal(q.totalCents, 54500);
    assert.equal(q.items[0].description, 'Haircut');
  });

  it('adds 15% VAT for a VAT-registered business (from its POS settings)', async () => {
    const res = await call(R.quotes.POST, 'POST', '/api/ops/quotes', { user: B.owner, body: { customerName: 'Corp', items: [{ description: 'Geyser', unitPriceCents: 1000001 }] } });
    assert.equal(res.json.quote.vatRegistered, true);
    assert.equal(res.json.quote.vatCents, 150000);
    assert.equal(res.json.quote.totalCents, 1150001);
  });

  it('numbers quotes without gaps or duplicates under concurrency', async () => {
    const make = () => call(R.quotes.POST, 'POST', '/api/ops/quotes', { user: A.owner, body: { customerName: 'Batch', items: [{ serviceId: svcCut }] } });
    const results = await Promise.all(Array.from({ length: 8 }, make));
    const numbers = results.map((r) => r.json.quote.number).sort();
    assert.equal(new Set(numbers).size, 8);
    assert.deepEqual(numbers, ['Q-0002', 'Q-0003', 'Q-0004', 'Q-0005', 'Q-0006', 'Q-0007', 'Q-0008', 'Q-0009']);
  });

  it('sends, is viewed, edits are refused, then the customer accepts and the lead is won', async () => {
    const sent = await call(R.send.POST, 'POST', `/api/ops/quotes/${quoteId}/send`, { user: A.owner, body: {} }, { id: quoteId });
    assert.equal(sent.status, 200, sent.text);
    assert.equal(sent.json.quote.status, 'sent');
    assert.equal(sent.json.emailed, true);
    const token = sent.json.link.split('/q/')[1];
    let lead = (await call(R.lead.GET, 'GET', `/api/ops/leads/${leadId}`, { user: A.owner }, { id: leadId })).json.lead;
    assert.equal(lead.status, 'quoted');

    assert.equal((await call(R.quote.PATCH, 'PATCH', `/api/ops/quotes/${quoteId}`, { user: A.owner, body: { notes: 'x' } }, { id: quoteId })).status, 409);

    const view = await call(R.pubQuote.GET, 'GET', `/api/public/quotes/${token}`, {}, { token });
    assert.equal(view.status, 200, view.text);
    assert.equal(view.json.quote.status, 'viewed');
    assert.equal(view.json.quote.leadId, undefined, 'internal ids stay private');
    assert.equal(view.json.business.name, 'Alpha Salon');

    const accept = await call(R.pubQuote.POST, 'POST', `/api/public/quotes/${token}`, { body: { decision: 'accepted', name: 'Thabo' } }, { token });
    assert.equal(accept.status, 200, accept.text);
    assert.equal(accept.json.status, 'accepted');
    const twice = await call(R.pubQuote.POST, 'POST', `/api/public/quotes/${token}`, { body: { decision: 'declined', name: 'Thabo' } }, { token });
    assert.equal(twice.status, 409);
    lead = (await call(R.lead.GET, 'GET', `/api/ops/leads/${leadId}`, { user: A.owner }, { id: leadId })).json.lead;
    assert.equal(lead.status, 'won');
    assert.deepEqual(lead.timeline.map((t: any) => t.kind).filter((k: string) => k.startsWith('quote')), ['quote_created', 'quote_sent', 'quote_viewed', 'quote_accepted']);
    assert.equal((await call(R.pubQuote.GET, 'GET', '/api/public/quotes/not-a-real-token-at-all-xx', {}, { token: 'not-a-real-token-at-all-xx' })).status, 404);
  });

  it('revises a declined quote: same number, revision 2, the old one superseded and its link dead', async () => {
    const q = (await call(R.quotes.POST, 'POST', '/api/ops/quotes', { user: A.owner, body: { customerName: 'Rev', customerEmail: 'rev@example.com', items: [{ serviceId: svcCut }] } })).json.quote;
    const sent = await call(R.send.POST, 'POST', `/api/ops/quotes/${q.id}/send`, { user: A.owner, body: {} }, { id: q.id });
    const token = sent.json.link.split('/q/')[1];
    assert.equal((await call(R.decision.POST, 'POST', `/api/ops/quotes/${q.id}/decision`, { user: A.owner, body: { decision: 'declined', note: 'Too pricey' } }, { id: q.id })).status, 200);
    const rev = await call(R.revise.POST, 'POST', `/api/ops/quotes/${q.id}/revise`, { user: A.owner, body: { items: [{ serviceId: svcCut, discountPercent: 10 }] } }, { id: q.id });
    assert.equal(rev.status, 201, rev.text);
    assert.equal(rev.json.quote.quoteNumber, q.quoteNumber);
    assert.equal(rev.json.quote.revision, 2);
    assert.equal(rev.json.quote.totalCents, 22500);
    const old = (await call(R.quote.GET, 'GET', `/api/ops/quotes/${q.id}`, { user: A.owner }, { id: q.id })).json.quote;
    assert.equal(old.status, 'superseded');
    assert.equal((await call(R.pubQuote.GET, 'GET', `/api/public/quotes/${token}`, {}, { token })).status, 404);
  });

  it('expires quotes past their date', async () => {
    const q = (await call(R.quotes.POST, 'POST', '/api/ops/quotes', { user: A.owner, body: { customerName: 'Old', customerEmail: 'old@example.com', items: [{ serviceId: svcCut }] } })).json.quote;
    await call(R.send.POST, 'POST', `/api/ops/quotes/${q.id}/send`, { user: A.owner, body: {} }, { id: q.id });
    await sql`UPDATE ops_quotes SET valid_until = CURRENT_DATE - 2 WHERE id = ${q.id}`;
    const cron = await call(R.cron.GET, 'GET', '/api/cron/ops', { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
    assert.equal(cron.status, 200, cron.text);
    assert.ok(cron.json.expiredQuotes >= 1);
    assert.equal((await call(R.quote.GET, 'GET', `/api/ops/quotes/${q.id}`, { user: A.owner }, { id: q.id })).json.quote.status, 'expired');
  });
});

describe('bookings', () => {
  const day = nextWeekday(3);

  it('offers slots in the business’s hours and time zone', async () => {
    const res = await call(R.availability.GET, 'GET', '/api/ops/availability', { user: A.owner, query: { serviceId: svcCut, from: day, days: '1' } });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.timezone, TZ);
    assert.equal(res.json.slots[0].startsAt, new Date(at(day, '08:00')).toISOString());
    // last start: 45 min must end by 17:00 -> 16:00 on a 30-minute grid
    assert.equal(res.json.slots.at(-1).startsAt, new Date(at(day, '16:00')).toISOString());
  });

  it('only one of many simultaneous requests gets the same slot (database-enforced)', async () => {
    const attempt = (i: number) => call(R.bookings.POST, 'POST', '/api/ops/bookings', {
      user: A.owner, body: { serviceId: svcCut, startsAt: at(day, '10:00'), customerName: `Racer ${i}`, customerPhone: '0825550000', notifyCustomer: false },
    });
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => attempt(i)));
    assert.equal(results.filter((r) => r.status === 201).length, 1, results.map((r) => r.status).join(','));
    assert.ok(results.filter((r) => r.status === 409).every((r) => r.json.code === 'SLOT_TAKEN'));
  });

  it('honours the buffer: the slot right after (inside the 15-minute buffer) is taken', async () => {
    const res = await call(R.availability.GET, 'GET', '/api/ops/availability', { user: A.owner, query: { serviceId: svcCut, from: day, days: '1' } });
    const starts = res.json.slots.map((s: any) => s.startsAt);
    assert.ok(!starts.includes(new Date(at(day, '10:00')).toISOString()));
    assert.ok(!starts.includes(new Date(at(day, '10:30')).toISOString()), '10:00 + 45 min + 15 min buffer blocks until 11:00');
    assert.ok(starts.includes(new Date(at(day, '11:00')).toISOString()));
    assert.ok(!starts.includes(new Date(at(day, '09:30')).toISOString()), '09:30 + 45 + 15 would run into 10:00');
  });

  it('a customer books online, gets a manage link, and can cancel', async () => {
    const closed = await call(R.book.POST, 'POST', `/api/public/ops/${A.businessId}/book`, {
      body: { serviceId: svcCut, startsAt: at(day, '13:00'), name: 'Zanele', email: 'zanele@example.com' },
    }, { businessId: A.businessId });
    assert.equal(closed.status, 403, 'online booking is off until the owner turns it on');
    await call(R.settings.PATCH, 'PATCH', '/api/ops/settings', { user: A.owner, body: { publicBookingEnabled: true } });

    const profile = await call(R.pub.GET, 'GET', `/api/public/ops/${A.businessId}`, {}, { businessId: A.businessId });
    assert.equal(profile.json.bookingOpen, true);
    assert.deepEqual(profile.json.services.map((s: any) => s.name).sort(), ['Consultation', 'Haircut']);

    const outside = await call(R.book.POST, 'POST', `/api/public/ops/${A.businessId}/book`, {
      body: { serviceId: svcCut, startsAt: at(day, '19:00'), name: 'Night Owl', email: 'owl@example.com' },
    }, { businessId: A.businessId });
    assert.equal(outside.status, 409);
    assert.equal(outside.json.code, 'SLOT_UNAVAILABLE');

    const booked = await call(R.book.POST, 'POST', `/api/public/ops/${A.businessId}/book`, {
      body: { serviceId: svcCut, startsAt: at(day, '13:00'), name: 'Zanele', email: 'zanele@example.com' },
    }, { businessId: A.businessId });
    assert.equal(booked.status, 201, booked.text);
    const token = booked.json.manageLink.split('/booking/')[1];
    const [n] = await sql`SELECT title FROM notifications WHERE user_id = ${A.owner.id} AND title LIKE 'New online booking%'`;
    assert.ok(n, 'the owner is told');

    const view = await call(R.pubBooking.GET, 'GET', `/api/public/bookings/${token}`, {}, { token });
    assert.equal(view.json.canCancel, true);
    const cancel = await call(R.pubBooking.POST, 'POST', `/api/public/bookings/${token}`, { body: { reason: 'Sick' } }, { token });
    assert.equal(cancel.status, 200, cancel.text);
    assert.equal(cancel.json.status, 'cancelled');
    const again = await call(R.book.POST, 'POST', `/api/public/ops/${A.businessId}/book`, {
      body: { serviceId: svcCut, startsAt: at(day, '13:00'), name: 'Someone Else', email: 'else@example.com' },
    }, { businessId: A.businessId });
    assert.equal(again.status, 201, 'a cancelled booking frees its slot');
  });

  it('time off removes slots; staff calendars book per person', async () => {
    const off = await call(R.timeOff.POST, 'POST', '/api/ops/time-off', { user: A.owner, body: { startsAt: at(day, '14:00'), endsAt: at(day, '16:00'), reason: 'Training' } });
    assert.equal(off.status, 201, off.text);
    let slots = (await call(R.availability.GET, 'GET', '/api/ops/availability', { user: A.owner, query: { serviceId: svcCut, from: day, days: '1' } })).json.slots;
    assert.ok(!slots.some((s: any) => s.startsAt === new Date(at(day, '14:30')).toISOString()));

    // Give the manager their own hours: the business now books by staff calendar.
    const mine = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 9 * 60, endMinute: 12 * 60 }));
    assert.equal((await call(R.hours.PUT, 'PUT', '/api/ops/hours', { user: A.owner, body: { userId: manager.id, blocks: mine } })).status, 200);
    slots = (await call(R.availability.GET, 'GET', '/api/ops/availability', { user: A.owner, query: { serviceId: svcCut, from: day, days: '1' } })).json.slots;
    assert.ok(slots.every((s: any) => s.staffUserId === manager.id));
    assert.equal(slots[0].startsAt, new Date(at(day, '09:00')).toISOString());
    assert.equal((await call(R.hours.PUT, 'PUT', '/api/ops/hours', { user: A.owner, body: { userId: outsider.id, blocks: mine } })).status, 400, 'not on staff');
    await call(R.hours.PUT, 'PUT', '/api/ops/hours', { user: A.owner, body: { userId: manager.id, blocks: [] } });
  });

  it('reschedules into a free slot, refuses a taken one, and closes after the fact', async () => {
    const b = (await call(R.bookings.POST, 'POST', '/api/ops/bookings', {
      user: A.owner, body: { serviceId: svcCut, startsAt: at(day, '08:00'), customerName: 'Mover', customerEmail: 'mover@example.com' },
    })).json.booking;
    const clash = await call(R.booking.PATCH, 'PATCH', `/api/ops/bookings/${b.id}`, { user: A.owner, body: { action: 'reschedule', startsAt: at(day, '10:00') } }, { id: b.id });
    assert.equal(clash.status, 409);
    const moved = await call(R.booking.PATCH, 'PATCH', `/api/ops/bookings/${b.id}`, { user: A.owner, body: { action: 'reschedule', startsAt: at(day, '08:30') } }, { id: b.id });
    assert.equal(moved.status, 200, moved.text);
    assert.equal(moved.json.booking.startsAt, new Date(at(day, '08:30')).toISOString());
    const early = await call(R.booking.PATCH, 'PATCH', `/api/ops/bookings/${b.id}`, { user: A.owner, body: { action: 'complete' } }, { id: b.id });
    assert.equal(early.status, 409, 'cannot complete before it starts');
    const other = await call(R.booking.PATCH, 'PATCH', `/api/ops/bookings/${b.id}`, { user: B.owner, body: { action: 'cancel' } }, { id: b.id });
    assert.equal(other.status, 404);
  });

  it('sends each reminder once', async () => {
    const soon = new Date(Date.now() + 3 * 3600000);
    soon.setUTCMinutes(0, 0, 0);
    await sql`
      INSERT INTO ops_bookings (business_id, service_name, customer_name, customer_email, starts_at, ends_at, blocked_until)
      VALUES (${A.businessId}, 'Haircut', 'Soon', 'soon@example.com', ${soon.toISOString()}, ${new Date(soon.getTime() + 2700000).toISOString()}, ${new Date(soon.getTime() + 2700000).toISOString()})
    `;
    const auth = { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } };
    const [r1, r2] = await Promise.all([call(R.cron.GET, 'GET', '/api/cron/ops', auth), call(R.cron.GET, 'GET', '/api/cron/ops', auth)]);
    assert.equal(r1.json.reminders.sent + r2.json.reminders.sent, 1);
    assert.equal((await call(R.cron.GET, 'GET', '/api/cron/ops', { headers: { authorization: 'Bearer wrong' } })).status, 401);
  });
});

describe('public enquiries', () => {
  it('turns an enquiry into a New lead, and blocks bots', async () => {
    const res = await call(R.enquiry.POST, 'POST', `/api/public/ops/${A.businessId}/enquiry`, {
      body: { name: 'Pule', email: 'pule@example.com', message: 'Do you do braids?', service: 'Braids' },
      headers: { 'x-forwarded-for': '10.0.0.1' },
    }, { businessId: A.businessId });
    assert.equal(res.status, 201, res.text);
    const [lead] = await sql`SELECT status, source, service_interest FROM ops_leads WHERE business_id = ${A.businessId} AND customer_name = 'Pule'`;
    assert.deepEqual({ ...lead }, { status: 'new', source: 'profile', service_interest: 'Braids' });
    const bot = await call(R.enquiry.POST, 'POST', `/api/public/ops/${A.businessId}/enquiry`, {
      body: { name: 'Bot', email: 'b@example.com', message: 'spam', vbl_hp_check: 'filled' }, headers: { 'x-forwarded-for': '10.0.0.2' },
    }, { businessId: A.businessId });
    assert.equal(bot.status, 400);
    assert.equal((await call(R.enquiry.POST, 'POST', '/api/public/ops/not-a-uuid/enquiry', { body: { name: 'X', email: 'x@example.com', message: 'hi' }, headers: { 'x-forwarded-for': '10.0.0.3' } }, { businessId: 'not-a-uuid' })).status, 404);
  });
});

describe('Jarvis', () => {
  const tool = (t: string, businessId: string, args: unknown = {}, idempotencyKey?: string) =>
    call(R.tools.POST, 'POST', '/api/jarvis/tools', { headers: jarvisHeaders, body: { tool: t, businessId, args, idempotencyKey } });

  it('needs the key, and a business that opted in', async () => {
    assert.equal((await call(R.tools.GET, 'GET', '/api/jarvis/tools', { headers: { 'x-jarvis-key': 'wrong' } })).status, 401);
    const off = await tool('get_business_summary', A.businessId);
    assert.equal(off.status, 403);
    assert.equal(off.json.code, 'JARVIS_NOT_ALLOWED');
    await call(R.settings.PATCH, 'PATCH', '/api/ops/settings', { user: A.owner, body: { jarvisLevel: 'observe' } });
    const list = await call(R.tools.GET, 'GET', '/api/jarvis/tools', { headers: jarvisHeaders });
    assert.deepEqual(list.json.businesses.map((b: any) => b.businessId), [A.businessId], 'Beta never opted in');
    assert.ok(list.json.tools.some((t: any) => t.name === 'cancel_booking'));
  });

  it('observe reads but cannot write', async () => {
    const s = await tool('get_business_summary', A.businessId);
    assert.equal(s.status, 200, s.text);
    assert.equal(s.json.result.business, 'Alpha Salon');
    assert.equal((await tool('create_lead', A.businessId, { customerName: 'J', customerPhone: '0820000001' })).status, 403);
    assert.equal((await tool('search_leads', B.businessId, {})).status, 403, 'and never another business');
  });

  it('assist prepares directly; customer-facing, discounted or typed prices wait for a person', async () => {
    await call(R.settings.PATCH, 'PATCH', '/api/ops/settings', { user: A.owner, body: { jarvisLevel: 'assist' } });
    const lead = await tool('create_lead', A.businessId, { customerName: 'Jarvis Lead', customerEmail: 'jl@example.com' }, key('j'));
    assert.equal(lead.json.status, 'done', lead.text);
    assert.equal(lead.json.result.source, 'jarvis');
    const leadId = lead.json.result.id;

    const draft = await tool('create_quote', A.businessId, { leadId, items: [{ serviceId: svcCut }] });
    assert.equal(draft.json.status, 'done', draft.text);
    assert.equal(draft.json.result.status, 'draft');

    const typed = await tool('create_quote', A.businessId, { leadId, items: [{ description: 'Special', unitPriceCents: 999 }] });
    assert.equal(typed.status, 202);
    assert.equal(typed.json.status, 'needs_approval');
    assert.match(typed.json.reasons.join(' '), /not in the service catalogue/);
    const discount = await tool('create_quote', A.businessId, { leadId, items: [{ serviceId: svcCut, discountPercent: 5 }] });
    assert.match(discount.json.reasons.join(' '), /discount/);

    const send = await tool('send_quote', A.businessId, { quoteId: draft.json.result.id });
    assert.equal(send.json.status, 'needs_approval');
    const [q] = await sql`SELECT status FROM ops_quotes WHERE id = ${draft.json.result.id}`;
    assert.equal(q.status, 'draft', 'nothing sent yet');

    const [n] = await sql`SELECT title FROM notifications WHERE user_id = ${A.owner.id} AND type = 'jarvis'`;
    assert.ok(n, 'the owner is asked');

    // A cashier cannot approve; Jarvis cannot approve itself (it has no session).
    assert.equal((await call(R.jreq.POST, 'POST', `/api/ops/jarvis-requests/${send.json.requestId}`, { user: cashier, body: { decision: 'approve' } }, { id: send.json.requestId })).status, 403);
    const approved = await call(R.jreq.POST, 'POST', `/api/ops/jarvis-requests/${send.json.requestId}`, { user: A.owner, body: { decision: 'approve' } }, { id: send.json.requestId });
    assert.equal(approved.status, 200, approved.text);
    assert.equal(approved.json.request.status, 'approved');
    const [q2] = await sql`SELECT status FROM ops_quotes WHERE id = ${draft.json.result.id}`;
    assert.equal(q2.status, 'sent');
    const [audit] = await sql`SELECT actor_type, actor_label FROM ops_audit_log WHERE entity_id = ${draft.json.result.id} AND action = 'quote.send'`;
    assert.equal(audit.actor_type, 'jarvis');
    assert.match(audit.actor_label, /approved by/);
    assert.equal((await call(R.jreq.POST, 'POST', `/api/ops/jarvis-requests/${send.json.requestId}`, { user: A.owner, body: { decision: 'approve' } }, { id: send.json.requestId })).status, 409, 'never twice');

    const rejected = await call(R.jreq.POST, 'POST', `/api/ops/jarvis-requests/${typed.json.requestId}`, { user: manager, body: { decision: 'reject' } }, { id: typed.json.requestId });
    assert.equal(rejected.json.request.status, 'rejected');
    const status = await call(R.tools.GET, 'GET', '/api/jarvis/tools', { headers: jarvisHeaders, query: { businessId: A.businessId, requestId: typed.json.requestId } });
    assert.equal(status.json.request.status, 'rejected');
  });

  it('bookings wait for approval at assist and run directly at execute; cancelling always waits', async () => {
    const day = nextWeekday(4);
    const avail = await tool('check_availability', A.businessId, { serviceId: svcCut, from: day, days: 1 });
    const slot = avail.json.result.slots[2];
    const args = { serviceId: svcCut, startsAt: slot.startsAt, customerName: 'Jarvis Booked', customerEmail: 'jb@example.com' };
    assert.equal((await tool('create_booking', A.businessId, args)).json.status, 'needs_approval');
    const forLead = (await tool('create_lead', A.businessId, { customerName: 'Lead Booker', customerPhone: '0820000009' })).json.result;
    const asked = await tool('create_booking', A.businessId, { serviceId: svcCut, startsAt: slot.startsAt, leadId: forLead.id });
    assert.match(asked.json.summary, /^Book Haircut on .*09:00 for Lead Booker$/, 'the approver reads a name and local time');
    await call(R.settings.PATCH, 'PATCH', '/api/ops/settings', { user: A.owner, body: { jarvisLevel: 'execute' } });
    const k = key('jb');
    const booked = await tool('create_booking', A.businessId, args, k);
    assert.equal(booked.json.status, 'done', booked.text);
    const replay = await tool('create_booking', A.businessId, args, k);
    assert.equal(replay.json.replayed, true);
    assert.equal(replay.json.result.booking.id, booked.json.result.booking.id);
    const offGrid = await tool('create_booking', A.businessId, { ...args, startsAt: at(day, '07:00') });
    assert.equal(offGrid.status, 409, 'Jarvis only takes open slots');
    const found = await tool('list_bookings', A.businessId, { customer: 'jarvis booked', status: 'confirmed' });
    assert.deepEqual(found.json.result.map((b: any) => b.id), [booked.json.result.booking.id], found.text);
    assert.ok((await tool('list_services', A.businessId)).json.result.some((x: any) => x.id === svcCut && x.priceCents === 25000));
    assert.equal((await tool('list_bookings', B.businessId)).status, 403, 'never a business that did not opt in');
    const cancel = await tool('cancel_booking', A.businessId, { bookingId: booked.json.result.booking.id });
    assert.equal(cancel.json.status, 'needs_approval');
    const reqs = await call(R.jreqs.GET, 'GET', '/api/ops/jarvis-requests', { user: A.owner, query: { status: 'pending' } });
    assert.ok(reqs.json.requests.some((r: any) => r.id === cancel.json.requestId));
  });

  it('an approval re-checks the business still allows it', async () => {
    assert.equal((await tool('cancel_booking', A.businessId, { bookingId: crypto.randomUUID() })).status, 404, 'no request for a booking that does not exist');
    const target = (await call(R.bookings.POST, 'POST', '/api/ops/bookings', {
      user: A.owner, body: { serviceName: 'Walk-in', durationMinutes: 30, startsAt: at(nextWeekday(5), '15:00'), customerName: 'Keep', customerPhone: '0827770000', notifyCustomer: false },
    })).json.booking;
    const pending = await tool('cancel_booking', A.businessId, { bookingId: target.id });
    await call(R.settings.PATCH, 'PATCH', '/api/ops/settings', { user: A.owner, body: { jarvisLevel: 'observe' } });
    const res = await call(R.jreq.POST, 'POST', `/api/ops/jarvis-requests/${pending.json.requestId}`, { user: A.owner, body: { decision: 'approve' } }, { id: pending.json.requestId });
    assert.equal(res.json.request.status, 'failed');
    assert.match(res.json.request.error, /no longer allowed/);
  });

  it('the audit log shows who did what', async () => {
    const log = await call(R.audit.GET, 'GET', '/api/ops/audit', { user: A.owner });
    assert.equal(log.status, 200);
    const actors = new Set(log.json.entries.map((e: any) => e.actorType));
    for (const t of ['user', 'jarvis', 'customer', 'system']) assert.ok(actors.has(t), `has ${t}`);
    assert.equal((await call(R.audit.GET, 'GET', '/api/ops/audit', { user: cashier })).status, 403);
  });
});

void makeRequest;
