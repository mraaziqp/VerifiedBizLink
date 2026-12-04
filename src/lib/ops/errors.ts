import { NextResponse } from 'next/server';
import { ZodError } from 'zod';

/** An expected refusal: the message is safe to show to the caller. */
export class OpsError extends Error {
  constructor(public status: number, public code: string, message: string, public detail?: Record<string, unknown>) {
    super(message);
    this.name = 'OpsError';
  }
}

export const notFound = (what: string) => new OpsError(404, 'NOT_FOUND', `${what} not found.`);
export const invalid = (message: string, detail?: Record<string, unknown>) => new OpsError(400, 'INVALID', message, detail);
export const conflict = (code: string, message: string, detail?: Record<string, unknown>) => new OpsError(409, code, message, detail);

/** Postgres error codes the services translate into OpsErrors. */
export function pgCode(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}

/** The response for anything a route throws. Unexpected errors never leak their message. */
export function opsErrorResponse(err: unknown): NextResponse {
  if (err instanceof OpsError) {
    return NextResponse.json({ error: err.message, code: err.code, ...(err.detail ? { detail: err.detail } : {}) }, { status: err.status });
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return NextResponse.json(
      { error: first ? `${first.path.join('.') || 'input'}: ${first.message}` : 'Invalid input.', code: 'INVALID', issues: err.issues },
      { status: 400 },
    );
  }
  console.error('[ops] unexpected error:', err);
  return NextResponse.json({ error: 'Something went wrong. Please try again.', code: 'INTERNAL' }, { status: 500 });
}
