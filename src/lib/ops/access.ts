import type { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth';
import { isStaff } from '@/lib/roles';
import db from '@/lib/db';
import { ensureOpsSchema } from './schema';
import { OpsError } from './errors';

/**
 * Who is acting, for which business, and what they may do.
 *
 * Every service function takes an OpsContext and filters every query by its
 * businessId; nothing reads a business id from the request body. The business
 * is resolved here, the same way the POS does it: one the caller owns, else
 * one where they hold an active staff role, else (platform staff only) a
 * read-only view of the business they named.
 */

export type OpsRole = 'owner' | 'manager' | 'staff' | 'viewer' | 'jarvis' | 'customer' | 'system';

export interface OpsActor {
  type: 'user' | 'jarvis' | 'customer' | 'system';
  userId: string | null;
  label: string;
}

export interface OpsContext {
  businessId: string;
  businessName: string;
  role: OpsRole;
  actor: OpsActor;
}

export type OpsCapability =
  | 'read'
  | 'leads.write'
  | 'quotes.write'
  | 'quotes.send'
  | 'quotes.decide'
  | 'bookings.write'
  | 'settings.write'
  | 'jarvis.configure'
  | 'jarvis.approve';

const MATRIX: Record<OpsCapability, OpsRole[]> = {
  read: ['owner', 'manager', 'staff', 'viewer', 'jarvis', 'system'],
  'leads.write': ['owner', 'manager', 'staff', 'jarvis', 'customer', 'system'],
  'quotes.write': ['owner', 'manager', 'jarvis'],
  'quotes.send': ['owner', 'manager', 'jarvis'],
  'quotes.decide': ['owner', 'manager', 'jarvis', 'customer'],
  'bookings.write': ['owner', 'manager', 'staff', 'jarvis', 'customer'],
  'settings.write': ['owner', 'manager'],
  'jarvis.configure': ['owner'],
  'jarvis.approve': ['owner', 'manager'],
};

export function can(ctx: OpsContext, capability: OpsCapability): boolean {
  return MATRIX[capability].includes(ctx.role);
}

export function assertCan(ctx: OpsContext, capability: OpsCapability): void {
  if (!can(ctx, capability)) {
    throw new OpsError(403, 'FORBIDDEN', ctx.role === 'viewer'
      ? 'Platform staff have read-only access to a business’s operations.'
      : 'Your role in this business does not allow this.');
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

const POS_ROLE_TO_OPS: Record<string, OpsRole> = { owner: 'owner', manager: 'manager', cashier: 'staff', stock_controller: 'staff' };

/** The signed-in caller's context, or an OpsError (401/403). */
export async function resolveOpsContext(req: NextRequest): Promise<OpsContext> {
  const session = await getSession(req);
  if (!session) throw new OpsError(401, 'UNAUTHENTICATED', 'Please sign in.');
  await ensureOpsSchema();

  const named = req.nextUrl.searchParams.get('businessId') || req.headers.get('x-business-id');
  const requested = isUuid(named) ? named : null;
  const actor: OpsActor = { type: 'user', userId: session.id, label: session.fullName || session.email };
  const ctx = (b: { id: string; name: string }, role: OpsRole): OpsContext => ({ businessId: String(b.id), businessName: String(b.name ?? ''), role, actor });

  const [own] = requested
    ? await db`SELECT id, COALESCE(company_name, name) AS name FROM businesses WHERE id = ${requested} AND user_id = ${session.id} LIMIT 1`
    : await db`SELECT id, COALESCE(company_name, name) AS name FROM businesses WHERE user_id = ${session.id} ORDER BY created_at DESC LIMIT 1`;
  if (own) return ctx(own as { id: string; name: string }, 'owner');

  const [assigned] = requested
    ? await db`
        SELECT sr.role, b.id, COALESCE(b.company_name, b.name) AS name FROM pos_staff_roles sr JOIN businesses b ON b.id = sr.business_id
        WHERE sr.user_id = ${session.id} AND sr.is_active = true AND b.id = ${requested} LIMIT 1`.catch(() => [])
    : await db`
        SELECT sr.role, b.id, COALESCE(b.company_name, b.name) AS name FROM pos_staff_roles sr JOIN businesses b ON b.id = sr.business_id
        WHERE sr.user_id = ${session.id} AND sr.is_active = true ORDER BY sr.created_at ASC LIMIT 1`.catch(() => []);
  if (assigned) return ctx(assigned as { id: string; name: string }, POS_ROLE_TO_OPS[String(assigned.role)] ?? 'staff');

  if (isStaff(session.role) && requested) {
    const [biz] = await db`SELECT id, COALESCE(company_name, name) AS name FROM businesses WHERE id = ${requested} LIMIT 1`;
    if (biz) return ctx(biz as { id: string; name: string }, 'viewer');
  }

  throw new OpsError(403, 'NO_BUSINESS', requested ? 'You do not have access to that business.' : 'Your account has no business yet.');
}

/** A context for a business by id, for the public pages, Jarvis and cron. The caller has already authenticated. */
export async function contextForBusiness(businessId: string, role: Extract<OpsRole, 'jarvis' | 'customer' | 'system'>, actor: OpsActor): Promise<OpsContext> {
  if (!isUuid(businessId)) throw new OpsError(404, 'NOT_FOUND', 'Business not found.');
  await ensureOpsSchema();
  const [biz] = await db`SELECT id, COALESCE(company_name, name) AS name FROM businesses WHERE id = ${businessId} LIMIT 1`;
  if (!biz) throw new OpsError(404, 'NOT_FOUND', 'Business not found.');
  return { businessId: String(biz.id), businessName: String(biz.name ?? ''), role, actor };
}
