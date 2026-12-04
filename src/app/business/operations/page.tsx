import { Suspense } from 'react';
import type { Metadata } from 'next';
import { OperationsApp } from '@/components/ops/operations-app';

export const metadata: Metadata = {
  title: 'Operations — leads, quotes & bookings | VerifiedBizLink',
};

export default function OperationsPage() {
  return (
    <div className="min-h-screen bg-slate-50/60 py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        <Suspense fallback={null}>
          <OperationsApp />
        </Suspense>
      </div>
    </div>
  );
}
