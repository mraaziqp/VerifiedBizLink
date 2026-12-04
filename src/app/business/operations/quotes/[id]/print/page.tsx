'use client';

import { use, useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/components/ops/client';
import { QuoteDocument, type QuoteDocBusiness, type QuoteDocData } from '@/components/ops/quote-document';

/** The owner's printable copy: Print → Save as PDF. */
export default function PrintQuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<{ quote: QuoteDocData; business: QuoteDocBusiness } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ quote: QuoteDocData; business: QuoteDocBusiness }>(`/api/ops/quotes/${id}?document=1`).then(setData).catch((e) => setError(e.message));
  }, [id]);
  if (error) return <p className="p-10 text-center">{error}</p>;
  if (!data) return null;
  return (
    <div className="max-w-3xl mx-auto p-4 sm:p-8 space-y-4 print:p-0">
      <div className="flex justify-end print:hidden"><Button onClick={() => window.print()}><Printer className="h-4 w-4 mr-1" />Print / save as PDF</Button></div>
      <QuoteDocument quote={data.quote} business={data.business} />
    </div>
  );
}
