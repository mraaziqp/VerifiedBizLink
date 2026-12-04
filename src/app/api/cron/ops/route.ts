import { NextRequest, NextResponse } from 'next/server';
import { cronAuthError } from '@/lib/cron-auth';
import { ensureOpsSchema } from '@/lib/ops/schema';
import { sendDueReminders } from '@/lib/ops/bookings';
import { expireQuotes } from '@/lib/ops/quotes';
import db from '@/lib/db';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * GET /api/cron/ops — hourly. Booking reminders (each sent once), quotes past
 * their date marked expired, Jarvis requests past their 48 hours closed, and
 * an in-app nudge for follow-ups that just fell due.
 */
export async function GET(request: NextRequest) {
  const denied = cronAuthError(request);
  if (denied) return denied;
  try {
    await ensureOpsSchema();
    const reminders = await sendDueReminders();
    const expiredQuotes = await expireQuotes();
    const expiredRequests = await db`UPDATE ops_jarvis_requests SET status = 'expired' WHERE status = 'pending' AND expires_at <= NOW() RETURNING id`;
    const due = await db`
      UPDATE ops_followups f SET notified_at = NOW()
      FROM ops_leads l
      WHERE l.id = f.lead_id AND f.done_at IS NULL AND f.notified_at IS NULL AND f.due_at <= NOW()
      RETURNING f.business_id, COALESCE(f.assigned_user_id, l.assigned_user_id) AS user_id, l.customer_name
    `;
    for (const f of due) {
      await db`
        INSERT INTO notifications (user_id, type, title, content)
        SELECT COALESCE(${f.user_id}::uuid, b.user_id), 'operations', ${`Follow up with ${f.customer_name}`}, 'A follow-up is due. Open Operations → Leads.'
        FROM businesses b WHERE b.id = ${f.business_id} AND COALESCE(${f.user_id}::uuid, b.user_id) IS NOT NULL
      `.catch(() => {});
    }
    return NextResponse.json({ ok: true, reminders, expiredQuotes, expiredRequests: expiredRequests.length, followupsNotified: due.length, errors: reminders.failed });
  } catch (error) {
    console.error('Operations cron failed', error);
    return NextResponse.json({ error: 'Operations cron failed' }, { status: 500 });
  }
}
