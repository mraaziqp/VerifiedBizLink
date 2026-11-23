/**
 * Automated Test Suite — ARP Cloud Solutions Shared Business Capabilities
 * 
 * Verifies Leads (Hustle Studio), Quotes (Hustle Studio 15% VAT & Milestones),
 * and Bookings (ShareHub Handover PIN & Slot Locking), plus Provenance Attribution
 * and Multi-Tenant Security.
 * 
 * Run: npx tsx --test --test-concurrency=1 scripts/arp-tests/arp-capabilities.test.ts
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startDatabase,
  stopDatabase,
  sql,
  createUser,
  call,
  setEnv,
  type Handler,
  type TestUser,
} from '../pos-tests/harness';

import { calculateQuoteFinancials } from '../../src/lib/arp/quotes-adapter';
import {
  checkSlotAvailability,
  recordConditionLog,
} from '../../src/lib/arp/bookings-adapter';
import { getProvenanceAttribution } from '../../src/lib/arp/provenance';

let leadsRoute: { GET: Handler; POST: Handler };
let leadIdRoute: { GET: Handler; PATCH: Handler };
let quotesRoute: { GET: Handler; POST: Handler };
let quoteIdRoute: { GET: Handler; PATCH: Handler };
let bookingsRoute: { GET: Handler; POST: Handler };
let bookingHandoverRoute: { POST: Handler };
let dashboardRoute: { GET: Handler };

let ownerA: TestUser;
let ownerB: TestUser;
let bizAId: string;
let bizBId: string;

describe('ARP Cloud Solutions — Shared Business Capabilities Suite', () => {
  before(async () => {
    setEnv('NODE_ENV', 'test');
    process.env.ARP_PARTNER_KEY = 'test-arp-partner-key-999';

    await startDatabase();

    // 1. Create businesses for multi-tenant isolation testing
    ownerA = await createUser('owner-a@test.local', 'authenticated_user');
    ownerB = await createUser('owner-b@test.local', 'authenticated_user');

    bizAId = 'a0000000-0000-0000-0000-000000000001';
    bizBId = 'b0000000-0000-0000-0000-000000000002';

    await sql`
      INSERT INTO businesses (id, company_name, user_id, status, package_type)
      VALUES (${bizAId}, 'Alpha Mechanical & Retail', ${ownerA.id}, 'approved', 'standard')
      ON CONFLICT (id) DO NOTHING
    `;

    await sql`
      INSERT INTO businesses (id, company_name, user_id, status, package_type)
      VALUES (${bizBId}, 'Beta Consulting Services', ${ownerB.id}, 'approved', 'free')
      ON CONFLICT (id) DO NOTHING
    `;

    // 2. Import API route handlers
    leadsRoute = await import('../../src/app/api/arp/leads/route');
    leadIdRoute = await import('../../src/app/api/arp/leads/[id]/route');
    quotesRoute = await import('../../src/app/api/arp/quotes/route');
    quoteIdRoute = await import('../../src/app/api/arp/quotes/[id]/route');
    bookingsRoute = await import('../../src/app/api/arp/bookings/route');
    bookingHandoverRoute = await import('../../src/app/api/arp/bookings/[id]/handover/route');
    dashboardRoute = await import('../../src/app/api/arp/dashboard/route');
  });

  after(async () => {
    await stopDatabase();
  });

  describe('1. Provenance Attribution Registry', () => {
    it('returns official attribution and credits originating engines', () => {
      const bookAttr = getProvenanceAttribution('bookings');
      assert.equal(bookAttr.poweredBy, 'ARP Cloud Solutions');
      assert.equal(bookAttr.originEngine, 'ShareHub');
      assert.match(bookAttr.badgeText, /ShareHub/);

      const quoteAttr = getProvenanceAttribution('quotes');
      assert.equal(quoteAttr.originEngine, 'Hustle Studio');
      assert.match(quoteAttr.badgeText, /Hustle Studio/);

      const leadAttr = getProvenanceAttribution('leads');
      assert.equal(leadAttr.originEngine, 'Hustle Studio');
      assert.match(leadAttr.badgeText, /Hustle Studio/);

      const posAttr = getProvenanceAttribution('pos');
      assert.equal(posAttr.originEngine, 'VerifiedBizLink');

      const diagAttr = getProvenanceAttribution('diagnostics');
      assert.equal(diagAttr.originEngine, 'Spark & Spanner');
    });
  });

  describe('2. Business Leads & Enquiry Management', () => {
    let createdLeadId: string;

    it('creates lead with origin application attribution via API', async () => {
      const res = await call(leadsRoute.POST, 'POST', '/api/arp/leads', {
        user: ownerA,
        body: {
          businessId: bizAId,
          customerName: 'Lerato Moloi',
          customerEmail: 'lerato@example.co.za',
          customerPhone: '+27829991122',
          source: 'verifiedbizlink_directory',
          serviceType: 'Fleet POS Installation',
          description: 'Need 4 mobile tills for market stalls.',
          estimatedValueCents: 1200000,
        },
      });

      assert.equal(res.status, 201);
      assert.equal(res.json.customerName, 'Lerato Moloi');
      assert.equal(res.json.status, 'new');
      assert.equal(res.json.currency, 'ZAR');
      assert.equal(res.json._arpEcosystem.originEngine, 'Hustle Studio');
      assert.equal(res.json._arpEcosystem.poweredBy, 'ARP Cloud Solutions');
      createdLeadId = res.json.id;
    });

    it('transitions lead status and records communication notes', async () => {
      // Add a note
      const noteRes = await call(
        leadIdRoute.PATCH,
        'PATCH',
        `/api/arp/leads/${createdLeadId}`,
        {
          user: ownerA,
          body: { action: 'add_note', text: 'Called client: requested formal PDF quote.' },
        },
        { id: createdLeadId }
      );

      assert.equal(noteRes.status, 200);
      assert.equal(noteRes.json.notes.length, 1);
      assert.match(noteRes.json.notes[0].text, /formal PDF quote/);

      // Transition status to 'contacted'
      const statusRes = await call(
        leadIdRoute.PATCH,
        'PATCH',
        `/api/arp/leads/${createdLeadId}`,
        {
          user: ownerA,
          body: { status: 'contacted' },
        },
        { id: createdLeadId }
      );

      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.json.status, 'contacted');
    });

    it('enforces multi-tenant isolation: Tenant B cannot access Tenant A lead', async () => {
      const crossRes = await call(
        leadIdRoute.GET,
        'GET',
        `/api/arp/leads/${createdLeadId}`,
        {
          user: ownerB, // Owner B has bizBId, trying to view bizAId lead
        },
        { id: createdLeadId }
      );

      // Must be 404 Not Found for caller B due to business scoping
      assert.equal(crossRes.status, 404);
    });
  });

  describe('3. Quotes & Estimates Engine', () => {
    it('calculates 15% South African VAT and milestone schedules accurately', () => {
      const lineItems = [
        { description: 'Mobile Till Terminal', quantity: 2, unitPriceCents: 400000 }, // R8,000.00
        { description: 'Installation & Training', quantity: 1, unitPriceCents: 200000 }, // R2,000.00
      ];

      const financials = calculateQuoteFinancials(lineItems, 15.0, [
        { label: '50% Upfront Deposit', percent: 50 },
        { label: '50% Final Handover', percent: 50 },
      ]);

      assert.equal(financials.subtotalCents, 1000000); // R10,000.00
      assert.equal(financials.vatRatePercent, 15.0);
      assert.equal(financials.vatAmountCents, 150000); // R1,500.00
      assert.equal(financials.totalCents, 1150000); // R11,500.00
      assert.equal(financials.milestones[0].amountCents, 575000); // R5,750.00
      assert.equal(financials.milestones[1].amountCents, 575000); // R5,750.00
    });

    it('creates, lists, and accepts a quotation with Hustle Studio provenance attribution', async () => {
      const createRes = await call(quotesRoute.POST, 'POST', '/api/arp/quotes', {
        user: ownerA,
        body: {
          client: {
            name: 'Moloi Trading',
            email: 'lerato@example.co.za',
            phone: '+27829991122',
            address: 'Johannesburg CBD',
          },
          lineItems: [
            { description: 'Retail POS Hardware', quantity: 1, unitPriceCents: 500000 },
          ],
          vatRatePercent: 15.0,
          milestones: [{ label: '100% On Delivery', percent: 100 }],
        },
      });

      assert.equal(createRes.status, 201);
      assert.equal(createRes.json.subtotalCents, 500000);
      assert.equal(createRes.json.vatAmountCents, 75000);
      assert.equal(createRes.json.totalCents, 575000);
      assert.equal(createRes.json.status, 'draft');
      assert.equal(createRes.json._arpEcosystem.originEngine, 'Hustle Studio');

      const quoteId = createRes.json.id;

      // Transition to accepted
      const acceptRes = await call(
        quoteIdRoute.PATCH,
        'PATCH',
        `/api/arp/quotes/${quoteId}`,
        {
          user: ownerA,
          body: { status: 'accepted' },
        },
        { id: quoteId }
      );

      assert.equal(acceptRes.status, 200);
      assert.equal(acceptRes.json.status, 'accepted');
      assert.ok(acceptRes.json.acceptedAt);
    });
  });

  describe('4. Appointments & Bookings Engine', () => {
    let bookingId: string;
    let handoverPin: string;

    const slotStart = '2026-12-05T10:00:00.000Z';
    const slotEnd = '2026-12-05T12:00:00.000Z';

    it('verifies slot availability and prevents double-bookings', async () => {
      // 1. Check slot is available before booking
      const availBefore = await checkSlotAvailability(bizAId, slotStart, slotEnd);
      assert.equal(availBefore, true);

      // 2. Create the booking
      const res = await call(bookingsRoute.POST, 'POST', '/api/arp/bookings', {
        user: ownerA,
        body: {
          serviceName: 'On-Site POS Installation & Network Setup',
          customerName: 'Lerato Moloi',
          customerEmail: 'lerato@example.co.za',
          customerPhone: '+27829991122',
          startDate: slotStart,
          endDate: slotEnd,
          totalAmountCents: 150000,
          depositAmountCents: 75000,
        },
      });

      assert.equal(res.status, 201);
      assert.equal(res.json.serviceName, 'On-Site POS Installation & Network Setup');
      assert.equal(res.json.status, 'confirmed');
      assert.equal(res.json._arpEcosystem.originEngine, 'ShareHub');

      bookingId = res.json.id;
      handoverPin = res.json.verificationCode;
      assert.equal(handoverPin.length, 8, 'Handover PIN must be 8 characters');

      // 3. Attempting to book the same slot must fail with 409 Conflict
      const conflictRes = await call(bookingsRoute.POST, 'POST', '/api/arp/bookings', {
        user: ownerA,
        body: {
          serviceName: 'Second conflicting appointment',
          customerName: 'Other Customer',
          customerEmail: 'other@example.co.za',
          startDate: '2026-12-05T11:00:00.000Z', // overlaps with 10:00 - 12:00
          endDate: '2026-12-05T13:00:00.000Z',
        },
      });

      assert.equal(conflictRes.status, 409);
      assert.match(conflictRes.json.error, /conflicts with an existing booking/);
    });

    it('validates customer Handover PIN (ShareHub Security Verification)', async () => {
      // Incorrect PIN attempt
      const badPinRes = await call(
        bookingHandoverRoute.POST,
        'POST',
        `/api/arp/bookings/${bookingId}/handover`,
        {
          user: ownerA,
          body: { pin: 'WRONGPIN' },
        },
        { id: bookingId }
      );

      assert.equal(badPinRes.status, 403);
      assert.match(badPinRes.json.error, /Invalid Handover PIN/);

      // Correct PIN attempt
      const goodPinRes = await call(
        bookingHandoverRoute.POST,
        'POST',
        `/api/arp/bookings/${bookingId}/handover`,
        {
          user: ownerA,
          body: { pin: handoverPin, notes: 'Customer arrived on site, technician dispatched.' },
        },
        { id: bookingId }
      );

      assert.equal(goodPinRes.status, 200);
      assert.equal(goodPinRes.json.status, 'active');
      assert.ok(goodPinRes.json.handoverVerifiedAt);
    });

    it('records pre-pickup and return condition inspection logs', async () => {
      const conditionRes = await recordConditionLog(bizAId, bookingId, {
        type: 'pickup',
        status: 'good',
        notes: 'Equipment checked and operational before handover.',
      });

      assert.equal(conditionRes.conditionLogs.length, 1);
      assert.equal(conditionRes.conditionLogs[0].type, 'pickup');
      assert.equal(conditionRes.conditionLogs[0].status, 'good');
    });
  });

  describe('5. Consolidated Telemetry & Dashboard', () => {
    it('aggregates live KPIs across Leads, Quotes, Bookings and originating apps', async () => {
      const dashRes = await call(dashboardRoute.GET, 'GET', '/api/arp/dashboard', {
        user: ownerA,
      });

      assert.equal(dashRes.status, 200);
      assert.ok(dashRes.json.overview.totalLeads >= 1);
      assert.ok(dashRes.json.overview.acceptedQuotes >= 1);
      assert.ok(dashRes.json.overview.upcomingBookings >= 1);
      assert.equal(dashRes.json._arpEcosystem.poweredBy, 'ARP Cloud Solutions');
    });
  });

  describe('6. Partner Key Service Authentication', () => {
    it('allows service-to-service calls using valid partner key', async () => {
      const serviceRes = await call(leadsRoute.GET, 'GET', '/api/arp/leads', {
        headers: {
          authorization: 'Bearer test-arp-partner-key-999',
          'x-arp-app-id': 'sharehub',
          'x-arp-business-id': bizAId,
        },
      });

      assert.equal(serviceRes.status, 200);
      assert.ok(Array.isArray(serviceRes.json.leads));
    });

    it('refuses invalid partner key with 401 Unauthorized', async () => {
      const invalidRes = await call(leadsRoute.GET, 'GET', '/api/arp/leads', {
        headers: {
          authorization: 'Bearer bogus-partner-key',
          'x-arp-business-id': bizAId,
        },
      });

      assert.equal(invalidRes.status, 401);
    });
  });
});
