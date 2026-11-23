/**
 * ARP Cloud Solutions — Business Leads & Enquiry Management Adapter
 * 
 * Provenance: Derived from Hustle Studio's multi-stage CRM pipeline (E:\Projects\HustleStudio)
 * and Consolidated Hub's enquiry intake (H:\ts\Consolidated-Hub).
 * Attribution: "Lead management powered by Hustle Studio • Built on ARP Cloud Solutions"
 */

import { randomUUID } from 'crypto';
import db from '@/lib/db';
import type { Lead, LeadNote, LeadStatus, CreateLeadInput, ARPAppId } from './types';
import { recordARPEvent } from './events';
import { withAttribution } from './provenance';

let leadsTableEnsured = false;

export async function ensureLeadsTable(): Promise<void> {
  if (leadsTableEnsured) return;
  await db`
    CREATE TABLE IF NOT EXISTS arp_leads (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      origin_app_id TEXT NOT NULL DEFAULT 'verifiedbizlink',
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      customer_phone TEXT,
      source TEXT NOT NULL DEFAULT 'directory',
      service_type TEXT,
      description TEXT,
      estimated_value_cents INTEGER DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'ZAR',
      status TEXT NOT NULL DEFAULT 'new',
      assigned_staff_id TEXT,
      custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS arp_lead_notes (
      id TEXT PRIMARY KEY,
      lead_id TEXT NOT NULL REFERENCES arp_leads(id) ON DELETE CASCADE,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_arp_leads_business ON arp_leads(business_id);
    CREATE INDEX IF NOT EXISTS idx_arp_leads_status ON arp_leads(status);
    CREATE INDEX IF NOT EXISTS idx_arp_leads_app ON arp_leads(origin_app_id);
    CREATE INDEX IF NOT EXISTS idx_arp_lead_notes_lead ON arp_lead_notes(lead_id);
  `;
  leadsTableEnsured = true;
}

function parseLeadRow(row: Record<string, unknown>, notes: LeadNote[] = []): Lead {
  return {
    id: String(row.id),
    businessId: String(row.business_id),
    originAppId: row.origin_app_id as ARPAppId,
    customerName: String(row.customer_name),
    customerEmail: String(row.customer_email),
    customerPhone: row.customer_phone ? String(row.customer_phone) : undefined,
    source: String(row.source),
    serviceType: row.service_type ? String(row.service_type) : undefined,
    description: row.description ? String(row.description) : undefined,
    estimatedValueCents: row.estimated_value_cents != null ? Number(row.estimated_value_cents) : undefined,
    currency: String(row.currency || 'ZAR'),
    status: row.status as LeadStatus,
    assignedStaffId: row.assigned_staff_id ? String(row.assigned_staff_id) : undefined,
    notes,
    customFields: typeof row.custom_fields === 'string' ? JSON.parse(row.custom_fields) : ((row.custom_fields as Record<string, unknown>) || {}),
    createdAt: new Date(row.created_at as string | number | Date).toISOString(),
    updatedAt: new Date(row.updated_at as string | number | Date).toISOString(),
  };
}

export async function createLead(input: CreateLeadInput): Promise<Lead> {
  await ensureLeadsTable();

  const id = `lead-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const originAppId = input.originAppId || 'verifiedbizlink';
  const customFieldsJson = JSON.stringify(input.customFields || {});

  await db`
    INSERT INTO arp_leads (
      id, business_id, origin_app_id, customer_name, customer_email, customer_phone,
      source, service_type, description, estimated_value_cents, currency, status,
      custom_fields, created_at, updated_at
    ) VALUES (
      ${id}, ${input.businessId}, ${originAppId}, ${input.customerName}, ${input.customerEmail},
      ${input.customerPhone || null}, ${input.source || 'directory'}, ${input.serviceType || null},
      ${input.description || null}, ${input.estimatedValueCents || 0}, ${input.currency || 'ZAR'},
      'new', ${customFieldsJson}::jsonb, ${now}, ${now}
    )
  `;

  await recordARPEvent('lead.created', input.businessId, originAppId, id, {
    customerName: input.customerName,
    customerEmail: input.customerEmail,
    source: input.source || 'directory',
  });

  return getLead(input.businessId, id) as Promise<Lead>;
}

export async function listLeads(
  businessId: string,
  options: { status?: LeadStatus; originAppId?: ARPAppId; limit?: number } = {}
): Promise<Lead[]> {
  await ensureLeadsTable();

  const limit = options.limit || 50;
  let rows: Record<string, unknown>[];

  if (options.status && options.originAppId) {
    rows = await db`
      SELECT * FROM arp_leads
      WHERE business_id = ${businessId} AND status = ${options.status} AND origin_app_id = ${options.originAppId}
      ORDER BY created_at DESC LIMIT ${limit}
    `;
  } else if (options.status) {
    rows = await db`
      SELECT * FROM arp_leads
      WHERE business_id = ${businessId} AND status = ${options.status}
      ORDER BY created_at DESC LIMIT ${limit}
    `;
  } else if (options.originAppId) {
    rows = await db`
      SELECT * FROM arp_leads
      WHERE business_id = ${businessId} AND origin_app_id = ${options.originAppId}
      ORDER BY created_at DESC LIMIT ${limit}
    `;
  } else {
    rows = await db`
      SELECT * FROM arp_leads
      WHERE business_id = ${businessId}
      ORDER BY created_at DESC LIMIT ${limit}
    `;
  }

  return rows.map((r) => parseLeadRow(r, []));
}

export async function getLead(businessId: string, leadId: string): Promise<Lead | null> {
  await ensureLeadsTable();

  const [row] = await db`
    SELECT * FROM arp_leads
    WHERE business_id = ${businessId} AND id = ${leadId}
    LIMIT 1
  `;

  if (!row) return null;

  const noteRows = await db`
    SELECT * FROM arp_lead_notes
    WHERE lead_id = ${leadId}
    ORDER BY created_at ASC
  `;

  const notes: LeadNote[] = noteRows.map((n) => ({
    id: String(n.id),
    leadId: String(n.lead_id),
    authorId: String(n.author_id),
    authorName: String(n.author_name),
    text: String(n.text),
    createdAt: new Date(n.created_at).toISOString(),
  }));

  return parseLeadRow(row, notes);
}

export async function updateLeadStatus(
  businessId: string,
  leadId: string,
  status: LeadStatus
): Promise<Lead> {
  await ensureLeadsTable();

  const existing = await getLead(businessId, leadId);
  if (!existing) {
    throw new Error(`Lead ${leadId} not found for business ${businessId}`);
  }

  const now = new Date().toISOString();
  await db`
    UPDATE arp_leads
    SET status = ${status}, updated_at = ${now}
    WHERE business_id = ${businessId} AND id = ${leadId}
  `;

  await recordARPEvent('lead.status_changed', businessId, existing.originAppId, leadId, {
    oldStatus: existing.status,
    newStatus: status,
  });

  return getLead(businessId, leadId) as Promise<Lead>;
}

export async function addLeadNote(
  businessId: string,
  leadId: string,
  authorId: string,
  authorName: string,
  text: string
): Promise<Lead> {
  await ensureLeadsTable();

  const existing = await getLead(businessId, leadId);
  if (!existing) {
    throw new Error(`Lead ${leadId} not found for business ${businessId}`);
  }

  const noteId = `note-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  await db`
    INSERT INTO arp_lead_notes (id, lead_id, author_id, author_name, text, created_at)
    VALUES (${noteId}, ${leadId}, ${authorId}, ${authorName}, ${text}, ${now})
  `;

  await db`
    UPDATE arp_leads SET updated_at = ${now} WHERE id = ${leadId}
  `;

  await recordARPEvent('lead.updated', businessId, existing.originAppId, leadId, {
    action: 'note_added',
    noteId,
  });

  return getLead(businessId, leadId) as Promise<Lead>;
}

export function getAttributedLead(lead: Lead) {
  return withAttribution('leads', lead as unknown as Record<string, unknown>);
}
