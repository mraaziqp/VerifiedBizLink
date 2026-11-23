/**
 * ARP Cloud Solutions — Canonical Ecosystem Capability Types
 * 
 * Defines standard interfaces for Leads, Quotes, Bookings, Provenance Attribution,
 * and Cross-Application Telemetry across all participating applications.
 */

export type ARPCapability = 'leads' | 'quotes' | 'bookings' | 'pos' | 'diagnostics';

export type ARPAppId = 
  | 'verifiedbizlink'
  | 'sharehub'
  | 'hustlestudio'
  | 'spark-spanner'
  | 'consolidated-hub'
  | 'financeplay'
  | 'fixflow';

/**
 * Ecosystem Capability Attribution & Provenance
 * Every response carries metadata acknowledging ARP Cloud Solutions and the originating engine.
 */
export interface ARPEcosystemAttribution {
  poweredBy: 'ARP Cloud Solutions';
  attributionUrl: 'https://arpcloudsolutions.co.za';
  capability: ARPCapability;
  originEngine: string;
  originUrl: string;
  badgeText: string;
}

/* ─────────────────────────────────────────────────────────────
 * 1. Business Leads & Enquiry Management Types
 * Sourced & Credited: Hustle Studio (CRM) + Consolidated Hub
 * ───────────────────────────────────────────────────────────── */

export type LeadStatus = 'new' | 'contacted' | 'quoted' | 'won' | 'lost';

export interface LeadNote {
  id: string;
  leadId: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string; // ISO 8601
}

export interface Lead {
  id: string;
  businessId: string;
  originAppId: ARPAppId;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  source: string; // e.g. 'verifiedbizlink_directory', 'website_form', 'marketplace'
  serviceType?: string;
  description?: string;
  estimatedValueCents?: number;
  currency: string; // default 'ZAR'
  status: LeadStatus;
  assignedStaffId?: string;
  notes: LeadNote[];
  customFields?: Record<string, unknown>;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

export interface CreateLeadInput {
  businessId: string;
  originAppId?: ARPAppId;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  source?: string;
  serviceType?: string;
  description?: string;
  estimatedValueCents?: number;
  currency?: string;
  customFields?: Record<string, unknown>;
}

/* ─────────────────────────────────────────────────────────────
 * 2. Quotes & Estimates Types
 * Sourced & Credited: Hustle Studio (15% VAT & PDF) + Hub (Milestones)
 * ───────────────────────────────────────────────────────────── */

export type QuoteStatus = 
  | 'draft'
  | 'sent'
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'expired'
  | 'cancelled';

export interface QuoteItem {
  id: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface QuoteMilestone {
  id: string;
  label: string;
  percent: number;
  amountCents: number;
  paid: boolean;
  dueDate?: string;
}

export interface QuoteClient {
  name: string;
  email: string;
  phone?: string;
  address?: string;
}

export interface QuoteMerchantBranding {
  companyName: string;
  companyAddress?: string;
  companyEmail?: string;
  companyPhone?: string;
  taxNumber?: string; // SARS VAT number
  logoUrl?: string;
  primaryColor?: string;
}

export interface Quote {
  id: string;
  businessId: string;
  originAppId: ARPAppId;
  leadId?: string;
  quoteNumber: string; // e.g. 'VBL-Q-2026-001'
  client: QuoteClient;
  branding?: QuoteMerchantBranding;
  lineItems: QuoteItem[];
  subtotalCents: number;
  vatRatePercent: number; // default 15.0 for South Africa
  vatAmountCents: number;
  totalCents: number;
  currency: string; // default 'ZAR'
  milestones: QuoteMilestone[];
  notes?: string;
  terms?: string;
  status: QuoteStatus;
  validUntil: string; // ISO 8601
  acceptedAt?: string;
  convertedToBookingId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateQuoteInput {
  businessId: string;
  originAppId?: ARPAppId;
  leadId?: string;
  quoteNumber?: string;
  client: QuoteClient;
  branding?: QuoteMerchantBranding;
  lineItems: Array<{
    description: string;
    quantity: number;
    unitPriceCents: number;
  }>;
  vatRatePercent?: number; // default 15
  currency?: string; // default 'ZAR'
  milestones?: Array<{
    label: string;
    percent: number;
  }>;
  notes?: string;
  terms?: string;
  validDays?: number; // default 14
}

/* ─────────────────────────────────────────────────────────────
 * 3. Appointments & Bookings Types
 * Sourced & Credited: ShareHub (Drizzle schema & Handover PIN)
 * ───────────────────────────────────────────────────────────── */

export type BookingStatus =
  | 'requested'
  | 'pending_payment'
  | 'pending_handover'
  | 'confirmed'
  | 'active'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export type DisputeStatus = 'none' | 'pending_review' | 'resolved';

export interface ConditionLog {
  id: string;
  type: 'pickup' | 'return';
  status: 'good' | 'minor_wear' | 'damaged';
  notes?: string;
  loggedAt: string;
  photoUrls?: string[];
}

export interface Booking {
  id: string;
  businessId: string;
  originAppId: ARPAppId;
  quoteId?: string;
  resourceId?: string; // e.g. technician, room, equipment, till
  serviceName: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  startDate: string; // ISO 8601
  endDate: string; // ISO 8601
  status: BookingStatus;
  disputeStatus: DisputeStatus;
  verificationCode: string; // Cryptographic Handover PIN (8 chars uppercase)
  handoverVerifiedAt?: string;
  handoverNotes?: string;
  totalAmountCents: number;
  depositAmountCents: number;
  currency: string; // default 'ZAR'
  conditionLogs: ConditionLog[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateBookingInput {
  businessId: string;
  originAppId?: ARPAppId;
  quoteId?: string;
  resourceId?: string;
  serviceName: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  startDate: string;
  endDate: string;
  totalAmountCents?: number;
  depositAmountCents?: number;
  currency?: string;
  notes?: string;
}

export interface TimeSlot {
  startTime: string; // ISO 8601
  endTime: string;   // ISO 8601
  available: boolean;
  reason?: string;
}

/* ─────────────────────────────────────────────────────────────
 * 4. Cross-Application Telemetry & Events
 * ───────────────────────────────────────────────────────────── */

export type ARPEventType =
  | 'lead.created'
  | 'lead.updated'
  | 'lead.status_changed'
  | 'lead.converted'
  | 'quote.created'
  | 'quote.sent'
  | 'quote.accepted'
  | 'quote.declined'
  | 'quote.converted'
  | 'booking.requested'
  | 'booking.confirmed'
  | 'booking.handover_verified'
  | 'booking.rescheduled'
  | 'booking.cancelled'
  | 'booking.completed';

export interface ARPEvent {
  id: string;
  type: ARPEventType;
  businessId: string;
  originAppId: ARPAppId;
  entityId: string;
  payload: Record<string, unknown>;
  timestamp: string;
  version: '1.0.0';
}

export interface EcosystemDashboardOverview {
  totalLeads: number;
  newLeads: number;
  leadsAwaitingFollowUp: number;
  quotesAwaitingAcceptance: number;
  acceptedQuotes: number;
  totalQuotedValueCents: number;
  upcomingBookings: number;
  pendingHandoverCount: number;
  completedBookings: number;
  byApp: Record<string, { leads: number; quotes: number; bookings: number }>;
}
