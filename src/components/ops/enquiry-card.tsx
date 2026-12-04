'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarCheck, CheckCircle2, Loader2, MessageSquareText } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

/** On a business's public profile: send an enquiry (becomes a lead), or book online if the business allows it. */
export function EnquiryCard({ businessId }: { businessId: string }) {
  const [info, setInfo] = useState<{ enquiriesOpen: boolean; bookingOpen: boolean; business: { name: string } } | null>(null);
  const [f, setF] = useState({ name: '', email: '', phone: '', service: '', message: '', vbl_hp_check: '' });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/public/ops/${businessId}`).then((r) => (r.ok ? r.json() : null)).then(setInfo).catch(() => setInfo(null));
  }, [businessId]);
  if (!info || (!info.enquiriesOpen && !info.bookingOpen)) return null;

  const send = async () => {
    setBusy(true); setError(null);
    try {
      const r = await fetch(`/api/public/ops/${businessId}/enquiry`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: f.name, email: f.email || null, phone: f.phone || null, service: f.service || null, message: f.message, vbl_hp_check: f.vbl_hp_check, source: 'profile' }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'That did not work.');
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="border border-slate-200 bg-white rounded-2xl">
      <CardContent className="p-5 space-y-3">
        {info.bookingOpen ? (
          <Button asChild className="w-full"><Link href={`/book/${businessId}`}><CalendarCheck className="h-4 w-4 mr-2" />Book online</Link></Button>
        ) : null}
        {info.enquiriesOpen ? (
          sent ? (
            <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700"><CheckCircle2 className="h-5 w-5" />Sent. {info.business.name} will get back to you.</p>
          ) : (
            <div className="space-y-2">
              <h3 className="font-black text-slate-900 text-xs uppercase tracking-widest flex items-center gap-1.5"><MessageSquareText className="h-4 w-4" />Send an enquiry</h3>
              <Input placeholder="Your name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
              <Input placeholder="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
              <Input placeholder="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
              <Input placeholder="What do you need? (optional)" value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })} />
              <Textarea placeholder="Your message" rows={3} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} />
              <input tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={f.vbl_hp_check} onChange={(e) => setF({ ...f, vbl_hp_check: e.target.value })} />
              {error ? <p className="text-xs text-rose-700">{error}</p> : null}
              <Button className="w-full" variant="outline" disabled={busy || !f.name.trim() || !f.message.trim() || (!f.email.trim() && !f.phone.trim())} onClick={send}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Send enquiry'}
              </Button>
            </div>
          )
        ) : null}
      </CardContent>
    </Card>
  );
}
