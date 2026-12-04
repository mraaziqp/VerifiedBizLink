import { z } from 'zod';
import db, { withTransaction, type Sql } from '@/lib/db';
import { assertCan, type OpsContext } from './access';
import { audit } from './audit';
import { conflict, notFound } from './errors';
import { assertStaffMember } from './settings';

export const LEAD_STATUSES = ['new', 'contacted', 'quoted', 'won', 'lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const LEAD_SOURCES = ['manual', 'profile', 'website', 'phone', 'walk_in', 'referral', 'social', 'jarvis', 'other'] as const;

/**
 * Which moves the pipeline allows. Won and Lost are closed but can be
 * reopened (back to Contacted) — a customer who comes back is the same lead.
 */
const TRANSITIONS: Record<LeadStatus, LeadStatus[]> = {
  new: ['contacted', 'quoted', 'won', 'lost'],
  contacted: ['quoted', 'won', 'lost'],
  quoted: ['contacted', 'won', 'lost'],
  won: ['contacted'],
  lost: ['contacted'],
};

export interface Lead {
  id: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  source: string;
  serviceInterest: string | null;
  message: string | null;
  estimatedValueCents: number | null;
  status: LeadStatus;
  lostReason: string | null;
  assignedUserId: string | null;
  nextFollowupAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
export const toLead = (r: Record<string, unknown>): Lead => ({
  id: String(r.id),
  customerName: String(r.customer_name),
  customerEmail: (r.customer_email as string) || null,
  customerPhone: (r.customer_phone as string) || null,
  source: String(r.source),
  serviceInterest: (r.service_interest as string) || null,
  message: (r.message as string) || null,
  estimatedValueCents: r.estimated_value_cents == null ? null : Number(r.estimated_value_cents),
  status: r.status as LeadStatus,
  lostReason: (r.lost_reason as string) || null,
  assignedUserId: r.assigned_user_id ? String(r.assigned_user_id) : null,
  nextFollowupAt: iso(r.next_followup_at),
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
});

const phone = z.string().trim().regex(/^[+0-9 ()-]{6,20}$/, 'Not a phone number');
export const leadCreateSchema = z.object({
  customerName: z.string().trim().min(1).max(160),
  customerEmail: z.string().trim().toLowerCase().email().max(200).optional().nullable(),
  customerPhone: phone.optional().nullable(),
  source: z.enum(LEAD_SOURCES).default('manual'),
  serviceInterest: z.string().trim().max(200).optional().nullable(),
  message: z.string().trim().max(5000).optional().nullable(),
  estimatedValueCents: z.number().int().min(0).max(1_000_000_000).optional().nullable(),
  assignedUserId: z.string().uuid().optional().nullable(),
}).strict().refine((l) => l.customerEmail || l.customerPhone, { message: 'An email address or a phone number is needed', path: ['customerEmail'] });

export const leadPatchSchema = z.object({
  customerName: z.string().trim().min(1).max(160),
  customerEmail: z.string().trim().toLowerCase().email().max(200).nullable(),
  customerPhone: phone.nullable(),
  serviceInterest: z.string().trim().max(200).nullable(),
  estimatedValueCents: z.number().int().min(0).max(1_000_000_000).nullable(),
  assignedUserId: z.string().uuid().nullable(),
  status: z.enum(LEAD_STATUSES),
  lostReason: z.string().trim().max(500).nullable(),
}).partial().strict();

/** Writes one timeline entry. */
export async function addActivity(
  ctx: OpsContext, leadId: string, kind: string, body: string | null, meta: Record<string, unknown> = {}, sql: Sql = db,
) {
  await sql`
    INSERT INTO ops_lead_activity (business_id, lead_id, kind, body, meta, actor_label, actor_user_id)
    VALUES (${ctx.businessId}, ${leadId}, ${kind}, ${body}, ${JSON.stringify(meta)}::jsonb, ${ctx.actor.label}, ${ctx.actor.userId})
  `;
}

export async function createLead(ctx: OpsContext, input: unknown): Promise<Lead> {
  assertCan(ctx, 'leads.write');
  const l = leadCreateSchema.parse(input);
  if (l.assignedUserId) await assertStaffMember(ctx.businessId, l.assignedUserId);
  return withTransaction(async (tx) => {
    const [row] = await tx`
      INSERT INTO ops_leads (business_id, customer_name, customer_email, customer_phone, source, service_interest, message,
                             estimated_value_cents, assigned_user_id, created_by_user_id)
      VALUES (${ctx.businessId}, ${l.customerName}, ${l.customerEmail ?? null}, ${l.customerPhone ?? null}, ${l.source},
              ${l.serviceInterest ?? null}, ${l.message ?? null}, ${l.estimatedValueCents ?? null}, ${l.assignedUserId ?? null},
              ${ctx.actor.type === 'user' ? ctx.actor.userId : null})
      RETURNING *
    `;
    await addActivity(ctx, String(row.id), 'created', l.message ?? null, { source: l.source }, tx);
    await audit(ctx, 'lead.create', 'lead', String(row.id), { customerName: l.customerName, source: l.source }, tx);
    return toLead(row);
  });
}

export async function getLead(ctx: OpsContext, id: string) {
  assertCan(ctx, 'read');
  const [row] = await db`SELECT * FROM ops_leads WHERE business_id = ${ctx.businessId} AND id = ${id}`;
  if (!row) throw notFound('Lead');
  const [activity, followups, quotes, bookings] = await Promise.all([
    db`SELECT id, kind, body, meta, actor_label, created_at FROM ops_lead_activity WHERE business_id = ${ctx.businessId} AND lead_id = ${id} ORDER BY created_at, id`,
    db`SELECT id, due_at, note, assigned_user_id, done_at FROM ops_followups WHERE business_id = ${ctx.businessId} AND lead_id = ${id} ORDER BY due_at`,
    db`SELECT id, quote_number, revision, status, total_cents, created_at FROM ops_quotes WHERE business_id = ${ctx.businessId} AND lead_id = ${id} ORDER BY created_at DESC`,
    db`SELECT id, service_name, starts_at, status FROM ops_bookings WHERE business_id = ${ctx.businessId} AND lead_id = ${id} ORDER BY starts_at DESC`,
  ]);
  return {
    ...toLead(row),
    timeline: activity.map((a) => ({ id: String(a.id), kind: a.kind, body: a.body ?? null, meta: a.meta ?? {}, actor: a.actor_label, at: iso(a.created_at) })),
    followups: followups.map((f) => ({ id: String(f.id), dueAt: iso(f.due_at), note: f.note ?? null, assignedUserId: f.assigned_user_id ?? null, doneAt: iso(f.done_at) })),
    quotes: quotes.map((q) => ({ id: String(q.id), number: q.revision > 1 ? `${q.quote_number} rev ${q.revision}` : q.quote_number, status: q.status, totalCents: Number(q.total_cents), createdAt: iso(q.created_at) })),
    bookings: bookings.map((b) => ({ id: String(b.id), serviceName: b.service_name, startsAt: iso(b.starts_at), status: b.status })),
  };
}

export const leadSearchSchema = z.object({
  query: z.string().trim().max(100).optional(),
  status: z.enum(LEAD_STATUSES).optional(),
  assignedUserId: z.string().uuid().optional(),
  followupDue: z.boolean().optional(),
  limit: z.number().int().min(1).max(200).default(50),
}).strict();

export async function searchLeads(ctx: OpsContext, input: unknown = {}): Promise<Lead[]> {
  assertCan(ctx, 'read');
  const f = leadSearchSchema.parse(input);
  const like = f.query ? `%${f.query.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const rows = await db`
    SELECT * FROM ops_leads
    WHERE business_id = ${ctx.businessId}
      AND (${f.status ?? null}::text IS NULL OR status = ${f.status ?? null})
      AND (${f.assignedUserId ?? null}::uuid IS NULL OR assigned_user_id = ${f.assignedUserId ?? null})
      AND (${f.followupDue ?? false} = false OR (next_followup_at IS NOT NULL AND next_followup_at <= NOW()))
      AND (${like}::text IS NULL OR customer_name ILIKE ${like} OR customer_email ILIKE ${like}
           OR customer_phone ILIKE ${like} OR service_interest ILIKE ${like})
    ORDER BY CASE WHEN status IN ('won', 'lost') THEN 1 ELSE 0 END, COALESCE(next_followup_at, created_at) ASC, created_at DESC
    LIMIT ${f.limit}
  `;
  return rows.map(toLead);
}

/** Changes a lead's details or moves it along the pipeline (validated against TRANSITIONS). */
export async function updateLead(ctx: OpsContext, id: string, input: unknown): Promise<Lead> {
  assertCan(ctx, 'leads.write');
  const patch = leadPatchSchema.parse(input);
  if (patch.assignedUserId) await assertStaffMember(ctx.businessId, patch.assignedUserId);
  return withTransaction(async (tx) => {
    const [row] = await tx`SELECT * FROM ops_leads WHERE business_id = ${ctx.businessId} AND id = ${id} FOR UPDATE`;
    if (!row) throw notFound('Lead');
    const before = toLead(row);
    if (patch.status && patch.status !== before.status && !TRANSITIONS[before.status].includes(patch.status)) {
      throw conflict('INVALID_TRANSITION', `A lead that is ${before.status} cannot move to ${patch.status}.`);
    }
    const n = { ...before, ...patch };
    if (!n.customerEmail && !n.customerPhone) throw conflict('CONTACT_REQUIRED', 'A lead needs an email address or a phone number.');
    const lostReason = n.status === 'lost' ? n.lostReason : null;
    const [updated] = await tx`
      UPDATE ops_leads SET customer_name = ${n.customerName}, customer_email = ${n.customerEmail}, customer_phone = ${n.customerPhone},
        service_interest = ${n.serviceInterest}, estimated_value_cents = ${n.estimatedValueCents}, assigned_user_id = ${n.assignedUserId},
        status = ${n.status}, lost_reason = ${lostReason}, updated_at = NOW()
      WHERE business_id = ${ctx.businessId} AND id = ${id} RETURNING *
    `;
    if (patch.status && patch.status !== before.status) {
      await addActivity(ctx, id, 'status', lostReason, { from: before.status, to: patch.status }, tx);
      if (patch.status === 'won' || patch.status === 'lost') {
        await tx`UPDATE ops_followups SET done_at = NOW() WHERE business_id = ${ctx.businessId} AND lead_id = ${id} AND done_at IS NULL`;
        await tx`UPDATE ops_leads SET next_followup_at = NULL WHERE id = ${id}`;
        updated.next_followup_at = null;
      }
    }
    if (patch.assignedUserId !== undefined && patch.assignedUserId !== before.assignedUserId) {
      await addActivity(ctx, id, 'assigned', null, { from: before.assignedUserId, to: patch.assignedUserId }, tx);
    }
    const changed = Object.fromEntries(Object.entries(patch).filter(([k, v]) => before[k as keyof Lead] !== v));
    await audit(ctx, 'lead.update', 'lead', id, { changed, previous: Object.fromEntries(Object.keys(changed).map((k) => [k, before[k as keyof Lead]])) }, tx);
    return toLead(updated);
  });
}

/** Moves a lead forward when a quote or booking is made for it, never backwards and never out of won/lost. */
export async function advanceLeadTo(ctx: OpsContext, leadId: string, status: 'quoted' | 'won', reason: Record<string, unknown>, tx: Sql) {
  const [row] = await tx`SELECT status FROM ops_leads WHERE business_id = ${ctx.businessId} AND id = ${leadId} FOR UPDATE`;
  if (!row) return;
  const order: LeadStatus[] = ['new', 'contacted', 'quoted', 'won'];
  const from = row.status as LeadStatus;
  if (from === 'lost' || from === 'won' || order.indexOf(from) >= order.indexOf(status)) return;
  await tx`UPDATE ops_leads SET status = ${status}, updated_at = NOW() WHERE id = ${leadId}`;
  await addActivity(ctx, leadId, 'status', null, { from, to: status, ...reason }, tx);
}

export const noteSchema = z.object({ text: z.string().trim().min(1).max(5000) }).strict();

export async function addLeadNote(ctx: OpsContext, leadId: string, input: unknown) {
  assertCan(ctx, 'leads.write');
  const { text } = noteSchema.parse(input);
  return withTransaction(async (tx) => {
    const [lead] = await tx`SELECT id FROM ops_leads WHERE business_id = ${ctx.businessId} AND id = ${leadId}`;
    if (!lead) throw notFound('Lead');
    await addActivity(ctx, leadId, 'note', text, {}, tx);
    await tx`UPDATE ops_leads SET updated_at = NOW() WHERE id = ${leadId}`;
    await audit(ctx, 'lead.note', 'lead', leadId, { length: text.length }, tx);
    return { ok: true };
  });
}

export const followupSchema = z.object({
  dueAt: z.string().datetime({ offset: true }),
  note: z.string().trim().max(1000).optional(),
  assignedUserId: z.string().uuid().optional().nullable(),
}).strict();

async function syncNextFollowup(leadId: string, tx: Sql) {
  await tx`
    UPDATE ops_leads SET next_followup_at = (SELECT MIN(due_at) FROM ops_followups WHERE lead_id = ${leadId} AND done_at IS NULL), updated_at = NOW()
    WHERE id = ${leadId}
  `;
}

export async function scheduleFollowup(ctx: OpsContext, leadId: string, input: unknown) {
  assertCan(ctx, 'leads.write');
  const f = followupSchema.parse(input);
  if (f.assignedUserId) await assertStaffMember(ctx.businessId, f.assignedUserId);
  return withTransaction(async (tx) => {
    const [lead] = await tx`SELECT status FROM ops_leads WHERE business_id = ${ctx.businessId} AND id = ${leadId} FOR UPDATE`;
    if (!lead) throw notFound('Lead');
    if (lead.status === 'won' || lead.status === 'lost') throw conflict('LEAD_CLOSED', `This lead is ${lead.status}; reopen it before scheduling a follow-up.`);
    const [row] = await tx`
      INSERT INTO ops_followups (business_id, lead_id, due_at, note, assigned_user_id)
      VALUES (${ctx.businessId}, ${leadId}, ${f.dueAt}, ${f.note ?? null}, ${f.assignedUserId ?? null}) RETURNING id, due_at
    `;
    await syncNextFollowup(leadId, tx);
    await addActivity(ctx, leadId, 'followup_scheduled', f.note ?? null, { followupId: String(row.id), dueAt: f.dueAt }, tx);
    await audit(ctx, 'lead.followup_schedule', 'lead', leadId, { followupId: String(row.id), dueAt: f.dueAt }, tx);
    return { id: String(row.id), dueAt: new Date(row.due_at).toISOString() };
  });
}

export async function completeFollowup(ctx: OpsContext, followupId: string, input: unknown = {}) {
  assertCan(ctx, 'leads.write');
  const { outcome } = z.object({ outcome: z.string().trim().max(1000).optional() }).strict().parse(input);
  return withTransaction(async (tx) => {
    const [f] = await tx`
      UPDATE ops_followups SET done_at = NOW() WHERE business_id = ${ctx.businessId} AND id = ${followupId} AND done_at IS NULL RETURNING lead_id
    `;
    if (!f) throw notFound('Open follow-up');
    await syncNextFollowup(String(f.lead_id), tx);
    await addActivity(ctx, String(f.lead_id), 'followup_done', outcome ?? null, { followupId }, tx);
    await audit(ctx, 'lead.followup_done', 'lead', String(f.lead_id), { followupId }, tx);
    return { ok: true };
  });
}

/** Open follow-ups due by a moment, oldest first: the "who do I call today" list. */
export async function dueFollowups(ctx: OpsContext, byIso: string = new Date().toISOString()) {
  assertCan(ctx, 'read');
  const rows = await db`
    SELECT f.id, f.lead_id, f.due_at, f.note, f.assigned_user_id, l.customer_name, l.customer_phone, l.customer_email, l.status
    FROM ops_followups f JOIN ops_leads l ON l.id = f.lead_id
    WHERE f.business_id = ${ctx.businessId} AND f.done_at IS NULL AND f.due_at <= ${byIso}
    ORDER BY f.due_at LIMIT 200
  `;
  return rows.map((r) => ({
    id: String(r.id), leadId: String(r.lead_id), dueAt: iso(r.due_at), note: r.note ?? null, assignedUserId: r.assigned_user_id ?? null,
    customerName: r.customer_name, customerPhone: r.customer_phone ?? null, customerEmail: r.customer_email ?? null, leadStatus: r.status,
  }));
}
