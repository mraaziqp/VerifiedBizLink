import { publicRoute } from '@/lib/ops/route';
import { publicBusinessProfile } from '@/lib/ops/public';

export const dynamic = 'force-dynamic';

/** GET — what a customer may do with this business online: enquire, book which services. */
export const GET = publicRoute<{ businessId: string }>(async (_req, { businessId }) => publicBusinessProfile(businessId));
