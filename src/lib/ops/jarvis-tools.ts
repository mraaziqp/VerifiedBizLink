import { z, type ZodTypeAny } from 'zod';
import db, { withTransaction } from '@/lib/db';
import { notifyJarvis } from '@/lib/jarvis';
import { contextForBusiness, type OpsContext } from './access';
import { audit } from './audit';
import { conflict, notFound, OpsError } from './errors';
import { idempotent } from './idempotency';
import * as leads from './leads';
import * as quotes from './quotes';
import * as bookings from './bookings';
import { getSettings, listServices, listStaff, type JarvisLevel } from './settings';
import { businessSummary } from './summary';
import { rand } from './notify';
import { formatLocal } from './time';

/**
 * What Jarvis can do in a business's operations, and on what terms.
 *
 * Jarvis is never the authority. Every tool goes through the same service
 * functions, validation and tenant checks as a person using the app, and:
 *
 *   1. The business must have opted in (Operations → Settings → Jarvis), at a
 *      level: observe (read), assist (read and prepare), execute (act).
 *   2. Some actions always need a signed-in owner or manager to say yes in
 *      VerifiedBizLink first: anything that messages a customer, cancels,
 *      discounts or uses a price that is not in the service catalogue. Below
 *      'execute', bookings and recorded decisions need that yes too.
 *      Jarvis cannot approve its own requests.
 *   3. Every call is audited as Jarvis; writes accept an idempotency key.
 */

export const LEVELS: JarvisLevel[] = ['off', 'observe', 'assist', 'execute'];
const atLeast = (have: JarvisLevel, need: JarvisLevel) => LEVELS.indexOf(have) >= LEVELS.indexOf(need);

interface ToolDef<S extends ZodTypeAny> {
  description: string;
  params: string;
  level: Exclude<JarvisLevel, 'off'>;
  input: S;
  /** Why this call needs a person's yes (empty: it may run now). */
  confirm?: (args: z.infer<S>, ctx: OpsContext, level: JarvisLevel) => Promise<string[]> | string[];
  /** One line a person reads when approving. */
  summarize: (args: z.infer<S>, ctx: OpsContext) => Promise<string> | string;
  run: (ctx: OpsContext, args: z.infer<S>) => Promise<unknown>;
}
type AnyTool = ToolDef<ZodTypeAny>;
/** Typed where it is written; erased in the registry so tools of different shapes can sit together. */
const tool = <S extends ZodTypeAny>(def: ToolDef<S>): AnyTool => def as unknown as AnyTool;

const id = z.string().uuid();
/** A time as the person approving reads it: the business's own clock. */
const localTime = async (ctx: OpsContext, at: string) => formatLocal(new Date(at), (await getSettings(ctx.businessId)).timezone);
const unlessExecute = (reason: string) => (_: unknown, __: OpsContext, level: JarvisLevel) => (level === 'execute' ? [] : [reason]);

export const JARVIS_TOOLS = {
  get_business_summary: tool({
    description: 'Today at a glance: leads by stage and follow-ups due, open quotes and their value, today’s bookings, approvals waiting.',
    params: '(none)',
    level: 'observe',
    input: z.object({}).strict(),
    summarize: () => 'Read the business summary',
    run: (ctx) => businessSummary(ctx),
  }),
  search_leads: tool({
    description: 'Find leads by name, email, phone or service; filter by stage, assignee or follow-up due.',
    params: 'query?, status? (new|contacted|quoted|won|lost), assignedUserId?, followupDue? (true), limit? (1-200)',
    level: 'observe',
    input: leads.leadSearchSchema,
    summarize: () => 'Search leads',
    run: (ctx, a) => leads.searchLeads(ctx, a),
  }),
  get_lead: tool({
    description: 'One lead with its full timeline, follow-ups, quotes and bookings.',
    params: 'leadId',
    level: 'observe',
    input: z.object({ leadId: id }).strict(),
    summarize: () => 'Read a lead',
    run: (ctx, a) => leads.getLead(ctx, a.leadId),
  }),
  create_lead: tool({
    description: 'Record a new enquiry. Needs a name and an email or phone. Source defaults to jarvis.',
    params: 'customerName, customerEmail?, customerPhone?, serviceInterest?, message?, estimatedValueCents?, source?, assignedUserId?',
    level: 'assist',
    input: z.object({}).passthrough(),
    summarize: (a) => `Create a lead for ${String((a as { customerName?: string }).customerName ?? 'a customer')}`,
    run: (ctx, a) => leads.createLead(ctx, { source: 'jarvis', ...a }),
  }),
  update_lead: tool({
    description: 'Change a lead’s details or move it along the pipeline (New → Contacted → Quoted → Won/Lost; Won/Lost can reopen to Contacted). lostReason with Lost.',
    params: 'leadId, then any of: status, lostReason, customerName, customerEmail, customerPhone, serviceInterest, estimatedValueCents, assignedUserId',
    level: 'assist',
    input: z.object({ leadId: id }).passthrough(),
    summarize: (a) => `Update lead ${a.leadId}`,
    run: (ctx, { leadId, ...patch }) => leads.updateLead(ctx, leadId, patch),
  }),
  add_lead_note: tool({
    description: 'Add a note to a lead’s timeline.',
    params: 'leadId, text',
    level: 'assist',
    input: z.object({ leadId: id, text: z.string() }).strict(),
    summarize: (a) => `Add a note to lead ${a.leadId}`,
    run: (ctx, a) => leads.addLeadNote(ctx, a.leadId, { text: a.text }),
  }),
  schedule_followup: tool({
    description: 'Schedule a follow-up on an open lead (ISO time with offset, e.g. 2026-12-08T09:00:00+02:00).',
    params: 'leadId, dueAt, note?, assignedUserId?',
    level: 'assist',
    input: z.object({ leadId: id }).passthrough(),
    summarize: (a) => `Schedule a follow-up on lead ${a.leadId}`,
    run: (ctx, { leadId, ...f }) => leads.scheduleFollowup(ctx, leadId, f),
  }),
  create_quote: tool({
    description:
      'Prepare a DRAFT quote (never sent by this). Price lines from the service catalogue (serviceId) wherever possible: a price you type, or any discount, needs the owner’s approval. VAT follows the business’s settings. Never invent a price.',
    params: 'leadId? (customer taken from it), customerName?, customerEmail?, customerPhone?, items: [{ serviceId?, description?, quantity?, unitPriceCents?, discountPercent? }], validDays?, notes?, terms?',
    level: 'assist',
    input: quotes.quoteCreateSchema,
    confirm: async (a, ctx) => {
      const { review } = await quotes.priceLines(ctx.businessId, a.items);
      return [
        ...(review.customPriceLines.length ? [`Line ${review.customPriceLines.join(', ')} uses a price that is not in the service catalogue`] : []),
        ...(review.discountedLines.length ? [`Line ${review.discountedLines.join(', ')} has a discount`] : []),
      ];
    },
    summarize: async (a, ctx) => {
      const { lines } = await quotes.priceLines(ctx.businessId, a.items);
      const s = await getSettings(ctx.businessId);
      const t = quotes.computeTotals(lines, { registered: s.vatRegistered, rateBps: s.vatRateBps });
      return `Draft a quote${a.customerName ? ` for ${a.customerName}` : ''}: ${lines.map((l) => `${l.quantityMilli / 1000} × ${l.description} @ ${rand(l.unitPriceCents)}${l.discountBps ? ` less ${l.discountBps / 100}%` : ''}`).join('; ')} — total ${rand(t.totalCents)}`;
    },
    run: (ctx, a) => quotes.createQuote(ctx, a),
  }),
  get_quote: tool({
    description: 'One quote with its lines, totals and status; or list quotes (status?, leadId?, query?) when quoteId is omitted.',
    params: 'quoteId? | status?, leadId?, query?, limit?',
    level: 'observe',
    input: z.object({ quoteId: id.optional() }).passthrough(),
    summarize: () => 'Read quotes',
    run: (ctx, { quoteId, ...filters }) => (quoteId ? quotes.getQuote(ctx, quoteId) : quotes.listQuotes(ctx, filters)),
  }),
  send_quote: tool({
    description: 'Email a quote to the customer with a link to view and accept it. Always needs the owner’s approval.',
    params: 'quoteId, message?',
    level: 'assist',
    input: z.object({ quoteId: id, message: z.string().max(2000).optional() }).strict(),
    confirm: () => ['Sends a quote to a customer'],
    summarize: async (a, ctx) => {
      const q = await quotes.getQuote(ctx, a.quoteId);
      return `Send quote ${q.number} (${rand(q.totalCents, q.currency)}) to ${q.customerName}${q.customerEmail ? ` <${q.customerEmail}>` : ''}`;
    },
    run: (ctx, a) => quotes.sendQuote(ctx, a.quoteId, { message: a.message }),
  }),
  record_quote_decision: tool({
    description: 'Record that the customer accepted or declined a sent quote (they told the business directly). Accepting marks the lead Won.',
    params: 'quoteId, decision (accepted|declined), note?',
    level: 'assist',
    input: z.object({ quoteId: id, decision: z.enum(['accepted', 'declined']), note: z.string().max(1000).optional() }).strict(),
    confirm: unlessExecute('Records a customer’s decision on a quote'),
    summarize: async (a, ctx) => `Record quote ${(await quotes.getQuote(ctx, a.quoteId)).number} as ${a.decision}`,
    run: (ctx, a) => quotes.recordDecision(ctx, a.quoteId, { decision: a.decision, note: a.note }),
  }),
  check_availability: tool({
    description: 'Open booking slots, in the business’s time zone, for a service (or a length in minutes) from a date for up to 31 days.',
    params: 'serviceId? | durationMinutes?, from (YYYY-MM-DD), days? (1-31, default 7), staffUserId?',
    level: 'observe',
    input: z.object({}).passthrough(),
    summarize: () => 'Check availability',
    run: async (ctx, a) => ({ ...(await bookings.availableSlots(ctx, a)), services: await listServices(ctx.businessId), staff: await listStaff(ctx.businessId) }),
  }),
  list_services: tool({
    description: 'The service catalogue: names, lengths and prices. Quote and book from these.',
    params: '(none)',
    level: 'observe',
    input: z.object({}).strict(),
    summarize: () => 'Read the services',
    run: (ctx) => listServices(ctx.businessId),
  }),
  list_bookings: tool({
    description: 'Find bookings by customer (name, email or phone), time range or status, earliest first. Gives the bookingId that moving or cancelling needs.',
    params: 'customer?, from? (ISO), to? (ISO), status? (confirmed|cancelled|completed|no_show), staffUserId?, limit? (1-500)',
    level: 'observe',
    input: bookings.bookingListSchema,
    summarize: () => 'Read bookings',
    run: (ctx, a) => bookings.listBookings(ctx, a),
  }),
  create_booking: tool({
    description: 'Book an open slot (from check_availability) for a customer or a lead. Emails the customer a confirmation.',
    params: 'serviceId, startsAt (ISO), staffUserId?, leadId? | customerName + customerEmail/customerPhone, quoteId?, notes?',
    level: 'assist',
    input: bookings.bookingCreateSchema,
    confirm: unlessExecute('Books an appointment and emails the customer'),
    summarize: async (a, ctx) => {
      const service = a.serviceId ? (await listServices(ctx.businessId)).find((x) => x.id === a.serviceId)?.name : a.serviceName;
      const customer = a.customerName ?? (a.leadId ? (await leads.getLead(ctx, a.leadId)).customerName : null);
      return `Book ${service ?? 'an appointment'} on ${await localTime(ctx, a.startsAt)}${customer ? ` for ${customer}` : ''}`;
    },
    run: (ctx, a) => bookings.createBooking(ctx, a),
  }),
  reschedule_booking: tool({
    description: 'Move a confirmed booking to another open slot. Emails the customer, so it always needs the owner’s approval.',
    params: 'bookingId, startsAt (ISO), staffUserId?',
    level: 'assist',
    input: bookings.rescheduleSchema.extend({ bookingId: id }),
    confirm: () => ['Moves a customer’s booking and emails them'],
    summarize: async (a, ctx) => {
      const b = await bookings.getBooking(ctx, a.bookingId);
      return `Move ${b.customerName}’s ${b.serviceName} from ${await localTime(ctx, b.startsAt)} to ${await localTime(ctx, a.startsAt)}`;
    },
    run: (ctx, { bookingId, ...r }) => bookings.rescheduleBooking(ctx, bookingId, r),
  }),
  cancel_booking: tool({
    description: 'Cancel a confirmed booking and tell the customer. Always needs the owner’s approval.',
    params: 'bookingId, reason?',
    level: 'assist',
    input: z.object({ bookingId: id, reason: z.string().max(500).optional() }).strict(),
    confirm: () => ['Cancels a customer’s booking'],
    summarize: async (a, ctx) => {
      const b = await bookings.getBooking(ctx, a.bookingId);
      return `Cancel ${b.customerName}’s ${b.serviceName} on ${await localTime(ctx, b.startsAt)}${a.reason ? ` (${a.reason})` : ''}`;
    },
    run: (ctx, a) => bookings.cancelBooking(ctx, a.bookingId, { reason: a.reason }),
  }),
};

export type JarvisToolName = keyof typeof JARVIS_TOOLS;

const JARVIS_ACTOR = { type: 'jarvis' as const, userId: null, label: 'Jarvis' };
const REQUEST_TTL_HOURS = 48;

/** The businesses that let Jarvis in, and how far. */
export async function jarvisBusinesses() {
  const rows = await db`
    SELECT s.business_id, COALESCE(b.company_name, b.name) AS name, s.jarvis_level, s.timezone
    FROM ops_settings s JOIN businesses b ON b.id = s.business_id WHERE s.jarvis_level <> 'off' ORDER BY name
  `.catch(() => []);
  return rows.map((r) => ({ businessId: String(r.business_id), name: r.name, level: r.jarvis_level, timezone: r.timezone }));
}

export function jarvisToolCatalogue() {
  return Object.entries(JARVIS_TOOLS).map(([name, t]) => ({ name, description: t.description, params: t.params, minimumLevel: t.level }));
}

export type ToolOutcome =
  | { status: 'done'; tool: string; result: unknown; replayed?: boolean }
  | { status: 'needs_approval'; tool: string; requestId: string; summary: string; reasons: string[]; expiresAt: string; replayed?: boolean };

/** One tool call from Jarvis, for one business. */
export async function runJarvisTool(input: { tool?: string; businessId?: string; args?: unknown; idempotencyKey?: string | null }): Promise<ToolOutcome> {
  const name = String(input.tool ?? '') as JarvisToolName;
  const def = (JARVIS_TOOLS as Record<string, AnyTool | undefined>)[name];
  if (!def) throw new OpsError(404, 'UNKNOWN_TOOL', `Unknown tool "${input.tool}". GET /api/jarvis/tools lists them.`);
  const ctx = await contextForBusiness(String(input.businessId ?? ''), 'jarvis', JARVIS_ACTOR);
  const { jarvisLevel } = await getSettings(ctx.businessId);
  if (!atLeast(jarvisLevel, def.level)) {
    throw new OpsError(403, 'JARVIS_NOT_ALLOWED', jarvisLevel === 'off'
      ? 'This business has not let Jarvis into its operations.'
      : `This business allows Jarvis to ${jarvisLevel}; ${name} needs ${def.level}.`);
  }
  const args = def.input.parse(input.args ?? {});

  if (def.level === 'observe') return { status: 'done', tool: name, result: await def.run(ctx, args) };

  const reasons = def.confirm ? await def.confirm(args, ctx, jarvisLevel) : [];
  const { result, replayed } = await idempotent(ctx, input.idempotencyKey, `jarvis:${name}`, async () => {
    if (!reasons.length) {
      return { status: 'done', tool: name, result: await def.run(ctx, args) } as ToolOutcome;
    }
    const summary = await def.summarize(args, ctx);
    const req = await withTransaction(async (tx) => {
      const [row] = await tx`
        INSERT INTO ops_jarvis_requests (business_id, tool, args, summary, reasons, expires_at)
        VALUES (${ctx.businessId}, ${name}, ${JSON.stringify(args)}::jsonb, ${summary}, ${reasons}, NOW() + make_interval(hours => ${REQUEST_TTL_HOURS}))
        RETURNING id, expires_at
      `;
      await audit(ctx, 'jarvis.request', 'jarvis_request', String(row.id), { tool: name, reasons }, tx);
      return row;
    });
    await tellOwner(ctx.businessId, 'Jarvis needs your approval', `${summary}. Approve or reject it in Operations → Jarvis.`);
    return { status: 'needs_approval', tool: name, requestId: String(req.id), summary, reasons, expiresAt: new Date(req.expires_at).toISOString() } as ToolOutcome;
  });
  return { ...result, ...(replayed ? { replayed } : {}) };
}

async function tellOwner(businessId: string, title: string, content: string) {
  await db`
    INSERT INTO notifications (user_id, type, title, content)
    SELECT user_id, 'jarvis', ${title}, ${content} FROM businesses WHERE id = ${businessId} AND user_id IS NOT NULL
  `.catch(() => {});
}

export interface JarvisRequest {
  id: string; tool: string; args: unknown; summary: string; reasons: string[]; status: string;
  result: unknown; error: string | null; decidedAt: string | null; expiresAt: string; createdAt: string;
}
const toRequest = (r: Record<string, unknown>): JarvisRequest => ({
  id: String(r.id), tool: String(r.tool), args: r.args, summary: String(r.summary), reasons: (r.reasons as string[]) ?? [],
  status: new Date(r.expires_at as string) < new Date() && r.status === 'pending' ? 'expired' : String(r.status),
  result: r.result ?? null, error: (r.error as string) || null, decidedAt: r.decided_at ? new Date(r.decided_at as string).toISOString() : null,
  expiresAt: new Date(r.expires_at as string).toISOString(), createdAt: new Date(r.created_at as string).toISOString(),
});

export async function listJarvisRequests(ctx: OpsContext, status?: string) {
  const rows = status === 'pending'
    ? await db`SELECT * FROM ops_jarvis_requests WHERE business_id = ${ctx.businessId} AND status = 'pending' AND expires_at > NOW() ORDER BY created_at DESC LIMIT 100`
    : await db`SELECT * FROM ops_jarvis_requests WHERE business_id = ${ctx.businessId} ORDER BY created_at DESC LIMIT 100`;
  return rows.map(toRequest);
}

export async function getJarvisRequest(businessId: string, requestId: string) {
  const [row] = await db`SELECT * FROM ops_jarvis_requests WHERE business_id = ${businessId} AND id = ${requestId}`;
  if (!row) throw notFound('Request');
  return toRequest(row);
}

/**
 * A person's answer to a Jarvis request. Approving runs the tool now, as
 * Jarvis "approved by <name>", after re-checking that the business still
 * allows it. Jarvis hears the outcome on its webhook.
 */
export async function decideJarvisRequest(ctx: OpsContext, requestId: string, decision: 'approve' | 'reject') {
  if (!['owner', 'manager'].includes(ctx.role)) throw new OpsError(403, 'FORBIDDEN', 'Only the owner or a manager can answer Jarvis.');
  const [claimed] = await db`
    UPDATE ops_jarvis_requests SET status = ${decision === 'approve' ? 'approved' : 'rejected'}, decided_by_user_id = ${ctx.actor.userId}, decided_at = NOW()
    WHERE business_id = ${ctx.businessId} AND id = ${requestId} AND status = 'pending' AND expires_at > NOW()
    RETURNING *
  `;
  if (!claimed) {
    const [row] = await db`SELECT status, expires_at FROM ops_jarvis_requests WHERE business_id = ${ctx.businessId} AND id = ${requestId}`;
    if (!row) throw notFound('Request');
    throw conflict('ALREADY_DECIDED', new Date(row.expires_at) < new Date() && row.status === 'pending' ? 'This request has expired.' : `This request was already ${row.status}.`);
  }
  await audit(ctx, `jarvis.${decision}`, 'jarvis_request', requestId, { tool: claimed.tool });
  if (decision === 'reject') {
    await notifyJarvis({ type: 'ops.request.rejected', title: `Rejected: ${claimed.summary}`, entityId: requestId, severity: 'notice' });
    return toRequest(claimed);
  }

  const name = String(claimed.tool) as JarvisToolName;
  const def = (JARVIS_TOOLS as Record<string, AnyTool | undefined>)[name];
  const jarvisCtx: OpsContext = { ...ctx, role: 'jarvis', actor: { type: 'jarvis', userId: ctx.actor.userId, label: `Jarvis (approved by ${ctx.actor.label})` } };
  try {
    const { jarvisLevel } = await getSettings(ctx.businessId);
    if (!def || !atLeast(jarvisLevel, def.level)) throw new OpsError(403, 'JARVIS_NOT_ALLOWED', 'Jarvis is no longer allowed to do this here.');
    const result = await def.run(jarvisCtx, def.input.parse(claimed.args));
    const [row] = await db`UPDATE ops_jarvis_requests SET result = ${JSON.stringify(result ?? null)}::jsonb WHERE id = ${requestId} RETURNING *`;
    await notifyJarvis({ type: 'ops.request.done', title: `Approved and done: ${claimed.summary}`, entityId: requestId });
    return toRequest(row);
  } catch (err) {
    const message = err instanceof OpsError ? err.message : err instanceof z.ZodError ? 'The request’s details are no longer valid.' : 'It could not be done.';
    if (!(err instanceof OpsError) && !(err instanceof z.ZodError)) console.error('[ops] approved Jarvis request failed:', err);
    const [row] = await db`UPDATE ops_jarvis_requests SET status = 'failed', error = ${message} WHERE id = ${requestId} RETURNING *`;
    await notifyJarvis({ type: 'ops.request.failed', title: `Approved but failed: ${claimed.summary}`, body: message, entityId: requestId, severity: 'warn' });
    return toRequest(row);
  }
}
