import { Metadata } from 'next';
import { ARPEcosystemDashboard } from '@/components/arp/arp-ecosystem-dashboard';

export const metadata: Metadata = {
  title: 'ARP Shared Business Capabilities | VerifiedBizLink',
  description: 'Manage Leads, Quotations, and Bookings connected across the ARP Cloud Solutions ecosystem.',
};

export default function BusinessEcosystemPage() {
  return (
    <div className="min-h-screen bg-slate-50/60 dark:bg-slate-950/60 py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-6">
        <ARPEcosystemDashboard />
      </div>
    </div>
  );
}
