import { createHash, randomBytes } from 'crypto';
import { sendRawEmail } from '@/lib/email';
import { CANONICAL_ORIGIN } from '@/lib/site-url';

/** Customer links (quote view, booking manage): only the hash is stored, so a database copy cannot open them. */
export function newPublicToken(): { token: string; hash: string } {
  const token = randomBytes(24).toString('base64url');
  return { token, hash: hashPublicToken(token) };
}
export const hashPublicToken = (token: string) => createHash('sha256').update(`ops:${token}`).digest('hex');

export function appOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, '');
  return configured && /^https?:\/\//.test(configured) ? configured : CANONICAL_ORIGIN;
}

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export const rand = (cents: number, currency = 'ZAR') =>
  `${currency === 'ZAR' ? 'R' : `${currency} `}${(cents / 100).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A plain, branded email body. Paragraphs are escaped; pass a button for the one action. */
export function emailHtml(opts: { businessName: string; heading: string; paragraphs: string[]; button?: { label: string; href: string }; footer?: string }) {
  const p = opts.paragraphs.map((t) => `<p style="margin:0 0 14px;line-height:1.5">${esc(t)}</p>`).join('');
  const button = opts.button
    ? `<p style="margin:22px 0"><a href="${esc(opts.button.href)}" style="background:#0f172a;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;display:inline-block">${esc(opts.button.label)}</a></p>
       <p style="font-size:12px;color:#64748b;word-break:break-all">Or open: ${esc(opts.button.href)}</p>`
    : '';
  return `<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;max-width:560px;margin:0 auto;padding:24px">
    <p style="font-size:13px;color:#64748b;margin:0 0 6px">${esc(opts.businessName)}</p>
    <h2 style="margin:0 0 18px;font-size:20px">${esc(opts.heading)}</h2>${p}${button}
    <p style="font-size:12px;color:#94a3b8;margin-top:28px">${esc(opts.footer ?? `Sent on behalf of ${opts.businessName} by VerifiedBizLink.`)}</p>
  </div>`;
}

/** Sends, and reports instead of throwing: callers decide what a failed email means. */
export async function trySend(to: string | null | undefined, subject: string, html: string): Promise<{ sent: boolean; error?: string }> {
  if (!to) return { sent: false, error: 'No email address' };
  try {
    await sendRawEmail(to, subject, html);
    return { sent: true };
  } catch (err) {
    console.error('[ops] email failed:', subject, err instanceof Error ? err.message : err);
    return { sent: false, error: 'The email could not be sent' };
  }
}
