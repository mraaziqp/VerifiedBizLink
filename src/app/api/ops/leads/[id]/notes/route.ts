import { opsRoute, jsonBody } from '@/lib/ops/route';
import { addLeadNote } from '@/lib/ops/leads';

export const dynamic = 'force-dynamic';

export const POST = opsRoute<{ id: string }>(async (req, ctx, { id }) => addLeadNote(ctx, id, await jsonBody(req)), 201);
