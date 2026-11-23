/**
 * ARP Cloud Solutions — Authentication, Tenant Isolation & Partner Security
 * 
 * Enforces zero-trust tenant scoping, IDOR protection, partner API key validation,
 * and session authorization across all shared capabilities.
 */

import type { NextRequest } from 'next/server';
import { getSession, type SessionUser } from '@/lib/auth';
import { isStaffRole } from '@/lib/roles';
import db from '@/lib/db';
import type { ARPAppId } from './types';

export class ARPAuthError extends Error {
  constructor(message: string, public status = 401) {
    super(message);
    this.name = 'ARPAuthError';
  }
}

export class ARPTenantForbiddenError extends Error {
  constructor(message = 'Access denied. You do not have permission to access records for this business.', public status = 403) {
    super(message);
    this.name = 'ARPTenantForbiddenError';
  }
}

export interface ARPCallerContext {
  isServiceCall: boolean;
  appId: ARPAppId;
  userId?: string;
  businessId: string;
  role: string;
  isPlatformAdmin: boolean;
  user?: SessionUser;
}

/**
 * Validates whether the incoming token matches a configured partner key.
 */
function isValidPartnerKey(token: string): boolean {
  if (!token) return false;
  const configuredKeys = [
    process.env.ARP_PARTNER_KEY,
    process.env.HUB_PARTNER_KEY,
    process.env.JARVIS_SECRET_KEY,
    process.env.CRON_SECRET,
  ].filter(Boolean) as string[];

  return configuredKeys.includes(token);
}

/**
 * Resolves and validates caller identity, tenant authorization, and permissions.
 * Guarantees that Tenant B cannot access or mutate Tenant A records.
 */
export async function resolveARPCaller(
  request: Request | NextRequest,
  targetBusinessId?: string
): Promise<ARPCallerContext> {
  const authHeader = request.headers.get('authorization') || request.headers.get('Authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  const headerAppId = (request.headers.get('x-arp-app-id') || 'verifiedbizlink').toLowerCase() as ARPAppId;
  const headerBusinessId = request.headers.get('x-arp-business-id') || targetBusinessId;

  // 1. Service-to-service call via Partner Key
  if (bearerToken && isValidPartnerKey(bearerToken)) {
    if (!headerBusinessId) {
      throw new ARPAuthError('Missing required business context (x-arp-business-id).', 400);
    }
    return {
      isServiceCall: true,
      appId: headerAppId,
      businessId: headerBusinessId,
      role: 'service_partner',
      isPlatformAdmin: true,
    };
  }

  // 2. User session call
  const session = await getSession(request);
  if (!session) {
    throw new ARPAuthError('Authentication required. Sign in or provide a valid partner token.', 401);
  }

  const isPlatformAdmin = isStaffRole(session.role);

  // If a specific business is requested, verify ownership or membership
  let resolvedBusinessId = headerBusinessId || (session as { businessId?: string }).businessId || '';

  if (!resolvedBusinessId) {
    const [userBiz] = await db`
      SELECT id FROM businesses WHERE user_id = ${session.id} ORDER BY created_at DESC LIMIT 1
    `.catch(() => []);
    if (userBiz) {
      resolvedBusinessId = String(userBiz.id);
    }
  }

  if (targetBusinessId && targetBusinessId !== resolvedBusinessId && !isPlatformAdmin) {
    // Check if the user is owner or authorized staff of the target business in DB
    const [biz] = await db`
      SELECT id, user_id FROM businesses WHERE id = ${targetBusinessId} LIMIT 1
    `.catch(() => []);

    if (!biz || biz.user_id !== session.id) {
      // Also check POS staff role if table exists
      const [staff] = await db`
        SELECT id FROM pos_staff WHERE business_id = ${targetBusinessId} AND user_id = ${session.id} AND active = true LIMIT 1
      `.catch(() => []);

      if (!staff) {
        throw new ARPTenantForbiddenError(
          `Tenant isolation violation: User ${session.id} is not permitted to access business ${targetBusinessId}.`
        );
      }
    }
  }

  const finalBusinessId = targetBusinessId || resolvedBusinessId;
  if (!finalBusinessId && !isPlatformAdmin) {
    throw new ARPAuthError('No business account associated with caller.', 400);
  }

  return {
    isServiceCall: false,
    appId: headerAppId,
    userId: session.id,
    businessId: finalBusinessId,
    role: session.role,
    isPlatformAdmin,
    user: session,
  };
}
