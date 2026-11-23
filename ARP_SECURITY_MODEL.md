# ARP CLOUD SOLUTIONS — SECURITY & MULTI-TENANT ISOLATION MODEL
**Document ID:** `ARP_SECURITY_MODEL.md`  
**Version:** `1.0.0`  
**Date:** `2026-11-23`  
**Author:** Principal Security Architect & Lead Integration Engineer  

---

## 1. Zero-Trust Ecosystem Principles

In the ARP Cloud Solutions federated ecosystem:
1. **Never trust client-supplied tenant identifiers**: Frontend headers such as `x-arp-business-id` are treated as untrusted claims until validated server-side against the authenticated caller's session token or cryptographic partner key.
2. **Strict tenant data isolation**: Queries must always bind `business_id` at the database level. No tenant can view, mutate, or query another tenant's leads, quotes, bookings, or financial records by altering parameters (IDOR protection).
3. **No database credential exposure**: Client applications never receive database connection strings or direct Firestore/Postgres credentials. All transactions route through authenticated server-side handlers.
4. **Least privilege access**: Service-to-service communication uses scoped partner API keys (`HUB_PARTNER_KEY`, `tracked_apps.apiKey`) restricted strictly to permitted capability endpoints.

---

## 2. Authentication & Authorization Matrix

```
Client (Browser / App)
         │  Session Cookie / Bearer Token
         ▼
Application Backend (e.g., VerifiedBizLink, ShareHub)
         │  Verifies User Session & Tenant Membership
         │  Signs / Injects Partner Key (`HUB_PARTNER_KEY`)
         ▼
ARP Integration Bus / Peer Capability Adapter
         │  1. Validates Partner Key against Ecosystem Registry
         │  2. Validates Business Tenant Authorization
         │  3. Validates Rate Limits & Request Nonce
         ▼
Capability Data Store (PostgreSQL / Firestore)
```

### 2.1 Role-Based Access Control (RBAC)
| Role | Leads Permissions | Quotes Permissions | Bookings Permissions | Billing Permissions |
| :--- | :--- | :--- | :--- | :--- |
| **Platform Super Admin** (`admin`) | Read-all (audited), Platform Analytics | Read-all (audited), Platform Volume | Read-all (audited), Dispute Override | Full platform controls |
| **Business Owner / Manager** | Create, View, Assign, Edit, Convert | Create, Edit, Send, Convert to Job | Create, Confirm, Reschedule, Cancel | Manage payment tokens & bank details |
| **Staff Member / Cashier / Host** | View assigned, Add notes | View assigned, Send link | View assigned, Verify handover PIN | No billing access |
| **End Customer / Client** | View own submitted enquiries | View own received quotes, Accept/Decline | View own bookings, Show handover PIN | Pay quote/booking deposits |

---

## 3. IDOR and Cross-Tenant Attack Defenses

1. **Deterministic Tenant Scoping:**
   - In SQL/PostgreSQL: Every query appends `AND business_id = $1` or uses Row-Level Security (RLS).
   - In Firestore: Records are partitioned either under tenant subcollections (`businesses/{businessId}/leads/{leadId}`) or enforce `resource.data.businessId == request.auth.token.businessId`.
2. **Handover PIN & Token Protection:**
   - Handover verification codes (`verificationCode`) are generated using cryptographically secure pseudorandom generators (`crypto.randomBytes(4).toString('hex').toUpperCase()`).
   - Rate limiting prevents brute-force attempts on handover verification: after 5 incorrect PIN submissions, the booking locks for 15 minutes and alerts the business owner.
3. **Document & PDF Security:**
   - PDF quotations and invoices generated via `jsPDF` do not expose predictable sequential URLs. They are either streamed directly to authorized sessions or stored in private S3/GCS buckets with signed, time-limited URLs (TTL: 15 minutes).

---

## 4. Webhook & Payment Verification Security

1. **PayFast ITN Signature Validation:**
   - Every webhook payload from PayFast must pass cryptographic hash validation (`MD5(param_string + passphrase)`).
   - Host validation: Webhooks verify originating IP against PayFast's official CIDR blocks or require development sandbox flags.
   - Idempotent processing: Duplicate transaction IDs (`pf_payment_id`) are logged and return HTTP 200 without duplicate credit execution.
2. **Ecosystem Webhook Outbox:**
   - Outbound webhooks between apps carry HMAC-SHA256 signatures (`x-arp-signature = HMAC_SHA256(payload, shared_secret)`).
   - Receiving adapters verify timestamps to prevent replay attacks (`|current_time - timestamp| <= 300s`).
