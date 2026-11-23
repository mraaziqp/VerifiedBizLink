# ARP CLOUD SOLUTIONS — DEPLOYMENT & OPERATIONS GUIDE
**Document ID:** `ARP_DEPLOYMENT_GUIDE.md`  
**Version:** `1.0.0`  
**Date:** `2026-11-23`  
**Author:** Principal DevOps Architect & Ecosystem Integration Lead  

---

## 1. Environment Configurations Across Ecosystem

Each application in the ARP Cloud Solutions ecosystem requires standard integration environment variables to communicate with peer capability adapters:

### 1.1 Universal Integration Variables
```env
# Central Hub URL
ARP_HUB_URL=https://arpcloudsolutions.co.za

# Application Identity & Scoped Partner Key
ARP_APP_ID=verifiedbizlink                  # or 'sharehub', 'hustlestudio', 'spark-spanner'
ARP_PARTNER_KEY=vbl_live_sec_...            # High-entropy partner key from Consolidated Hub

# Feature Flags (Safe Rollout Controls)
FEATURE_ARP_SHARED_LEADS=true
FEATURE_ARP_SHARED_QUOTES=true
FEATURE_ARP_SHARED_BOOKINGS=true
FEATURE_ARP_BRANDING=true

# Notification & Webhook Secrets
ARP_WEBHOOK_SECRET=whsec_...
```

---

## 2. Shared Provenance Branding Component (`ARPPoweredBy`)

The reusable React / Next.js component provides consistent attribution while giving credit to the originating application.

### Implementation:
```tsx
import React from 'react';

export interface ARPPoweredByProps {
  originApp?: 'sharehub' | 'hustlestudio' | 'verifiedbizlink' | 'spark-spanner';
  capability?: 'leads' | 'quotes' | 'bookings' | 'pos' | 'diagnostics';
  mode?: 'compact' | 'extended';
  className?: string;
}

const CAPABILITY_CREDITS = {
  leads: { name: 'Hustle Studio', url: 'https://hustlestudio.co.za' },
  quotes: { name: 'Hustle Studio', url: 'https://hustlestudio.co.za' },
  bookings: { name: 'ShareHub', url: 'https://market.arpcloudsolutions.co.za' },
  pos: { name: 'VerifiedBizLink', url: 'https://verifiedbizlink.co.za' },
  diagnostics: { name: 'Spark & Spanner', url: 'https://sparkandspanner.co.za' },
};

export const ARPPoweredBy: React.FC<ARPPoweredByProps> = ({
  capability,
  mode = 'compact',
  className = '',
}) => {
  const credit = capability ? CAPABILITY_CREDITS[capability] : null;

  return (
    <div className={`inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 select-none ${className}`}>
      <span>Powered by</span>
      <a
        href="https://arpcloudsolutions.co.za"
        target="_blank"
        rel="noopener noreferrer"
        className="font-semibold text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 transition"
      >
        ARP Cloud Solutions
      </a>
      {mode === 'extended' && credit && (
        <>
          <span className="text-slate-300 dark:text-slate-600">•</span>
          <span>Engine:</span>
          <a
            href={credit.url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-slate-600 dark:text-slate-300 hover:underline"
          >
            {credit.name}
          </a>
        </>
      )}
    </div>
  );
};
```

---

## 3. Deployment Runbook & Checklist

1. **Verify Database Connectivity:** Ensure target databases (Postgres / Firestore) are running and migrations applied.
2. **Set Environment Keys:** Add `ARP_HUB_URL`, `ARP_APP_ID`, and `ARP_PARTNER_KEY` in AWS Amplify / Vercel / Railway console.
3. **Execute Pre-Deployment Build:** Run `npm run typecheck` and `npm run test` across modified applications.
4. **Deploy Incrementally:** Deploy capability providers first (ShareHub for Bookings, Hustle Studio for Quotes/Leads, Hub for Registry).
5. **Verify Health:** Probe `/api/v1/health` and verify telemetry status on `arpcloudsolutions.co.za/admin/tracked-apps`.
