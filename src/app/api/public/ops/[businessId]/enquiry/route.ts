import { z } from 'zod';
import { publicRoute, jsonBody } from '@/lib/ops/route';
import { customerContext, guardPublic, tellBusiness } from '@/lib/ops/public';
import { createLead } from '@/lib/ops/leads';
import { getSettings } from '@/lib/ops/settings';
import { OpsError } from '@/lib/ops/errors';

export const dynamic = 'force-dynamic';

const enquirySchema = z.object({
  name: z.string().trim().min(1).max(160),
  email: z.string().trim().email().max(200).optional().nullable(),
  phone: z.string().trim().max(20).optional().nullable(),
  service: z.string().trim().max(200).optional().nullable(),
  message: z.string().trim().min(1).max(5000),
  source: z.enum(['profile', 'website']).default('profile'),
}).passthrough();

/** POST — a customer's enquiry from the business's profile or website. Becomes a New lead. */
export const POST = publicRoute<{ businessId: string }>(async (req, { businessId }) => {
  const body = await jsonBody(req);
  await guardPublic(req, `enquiry:${businessId}`, body);
  const e = enquirySchema.parse(body);
  const ctx = await customerContext(businessId, e.name);
  if (!(await getSettings(ctx.businessId)).publicEnquiryEnabled) throw new OpsError(403, 'CLOSED', 'This business is not taking enquiries online.');
  const lead = await createLead(ctx, {
    customerName: e.name, customerEmail: e.email || null, customerPhone: e.phone || null,
    serviceInterest: e.service || null, message: e.message, source: e.source,
  });
  await tellBusiness(ctx.businessId, `New enquiry from ${e.name}`, e.service ? `About: ${e.service}` : e.message.slice(0, 140), 'ops.lead.new', lead.id);
  return { ok: true, message: 'Thank you. Your enquiry was sent.' };
}, 201);
