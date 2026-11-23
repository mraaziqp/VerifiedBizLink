# ARP CLOUD SOLUTIONS — MIGRATION & BACKWARDS COMPATIBILITY PLAN
**Document ID:** `ARP_MIGRATION_PLAN.md`  
**Version:** `1.0.0`  
**Date:** `2026-11-23`  
**Author:** Principal Software Architect & Lead Integration Engineer  

---

## 1. Zero-Downtime Migration Principles

1. **Additive Schema Only:** Never rename, drop, or alter existing operational columns in PostgreSQL or Firestore collections. All capability fields must be introduced with `IF NOT EXISTS` and nullable defaults.
2. **Feature Flags First:** Capability adapters are wrapped in feature flags (`FEATURE_ARP_SHARED_LEADS`, `FEATURE_ARP_SHARED_QUOTES`, `FEATURE_ARP_SHARED_BOOKINGS`). If a flag is disabled, the host application falls back 100% to its original local behavior.
3. **Dual-Read / Dual-Write Phasing:** During migration phases, existing applications continue writing to their native stores while publishing to the shared capability bus.
4. **Verified Rollback Procedures:** Every phase includes an immediate single-variable rollback toggle that requires zero database rollbacks.

---

## 2. Phased Rollout Sequence

```
Phase 1: Ecosystem Audit & Baseline Validation (COMPLETE)
   │
Phase 2: Canonical Contract & Security Definition (COMPLETE)
   │
Phase 3: Core Capability Adapters & Provenance Branding Component (ACTIVE)
   │   • Deploy ARPPoweredBy component to all apps
   │   • Deploy Leads Adapter (wrapping Hustle Studio / Hub)
   │   • Deploy Quotes Adapter (wrapping Hustle Studio / Hub)
   │   • Deploy Bookings Adapter (wrapping ShareHub)
   │
Phase 4: Consumer App Wiring & Cross-Capability Integration
   │   • VerifiedBizLink consumes Bookings (ShareHub) & Quotes (Hustle Studio)
   │   • ShareHub consumes Merchant Directory (VerifiedBizLink) & Quotes (Hustle Studio)
   │   • Spark & Spanner consumes Bookings & PDF Job Cards
   │
Phase 5: Consolidated Telemetry & Central Dashboard
   │   • Live overview on arpcloudsolutions.co.za
   │
Phase 6: Final Verification, Security Auditing & Go-Live
```

---

## 3. Database Schema Migration Specifications

### 3.1 PostgreSQL Additive Migrations (VerifiedBizLink & ShareHub)
```sql
-- Additive ecosystem tracking columns (Non-breaking)
ALTER TABLE IF EXISTS businesses
  ADD COLUMN IF NOT EXISTS arp_ecosystem_enabled BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS external_hub_id VARCHAR(64);

ALTER TABLE IF EXISTS bookings
  ADD COLUMN IF NOT EXISTS origin_app_id VARCHAR(64) DEFAULT 'sharehub',
  ADD COLUMN IF NOT EXISTS external_quote_id VARCHAR(64),
  ADD COLUMN IF NOT EXISTS external_lead_id VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_bookings_origin_app_id ON bookings(origin_app_id);
CREATE INDEX IF NOT EXISTS idx_bookings_external_quote_id ON bookings(external_quote_id);
```

### 3.2 Firestore Namespacing (Consolidated Hub & Hustle Studio)
- Preserves `FIRESTORE_COLLECTION_PREFIX` (`hub_`).
- Introduces `_arp_origin` object within documents:
  ```json
  {
    "_arp_origin": {
      "appId": "hustlestudio",
      "migratedAt": 1763892000000,
      "schemaVersion": "1.0.0"
    }
  }
  ```

---

## 4. Rollback Strategies by Capability

| Failure Scenario | Immediate Action | Data Impact | Rollback Recovery Time |
| :--- | :--- | :--- | :--- |
| **Leads Adapter Failure** | Toggle `FEATURE_ARP_SHARED_LEADS=false` in app environment | None; apps revert to local enquiry forms | < 60 seconds (instant env reload) |
| **Quotes/PDF Rendering Error** | Toggle `FEATURE_ARP_SHARED_QUOTES=false` | None; apps revert to local invoice views | < 60 seconds |
| **Bookings API Timeout** | Local offline appointment queue activates; retries on reconnect | Zero data loss; requests buffered locally | Automatic recovery |
| **Central Hub Outage** | Applications continue standalone operation using cached credentials | Central telemetry delayed; core apps unaffected | Zero downtime |
