# ARP CLOUD SOLUTIONS — SHARED BUSINESS ARCHITECTURE
**Document ID:** `ARP_SHARED_ARCHITECTURE.md`  
**Version:** `1.0.0`  
**Date:** `2026-11-23`  
**Author:** Principal Software Architect & Ecosystem Integration Lead  

---

## 1. Architectural Philosophy: The Federated Ecosystem Model

Rather than forcing disparate applications onto a single rigid database or introducing fragile, expensive microservices infrastructure, ARP Cloud Solutions employs a **Federated Modular Capability Architecture**.

```
                       ┌──────────────────────────────────────────────┐
                       │           ARP CLOUD SOLUTIONS                │
                       │           (Consolidated Hub)                 │
                       │   • Master App & Partner Registry            │
                       │   • Cross-App Telemetry & Events             │
                       │   • Central Business Dashboard               │
                       │   • Unified PayFast Payment Gateway          │
                       └──────────────────────┬───────────────────────┘
                                              │
                      Secure Capability Bus / REST & Event Adapters
                                              │
        ┌───────────────────┬─────────────────┴───────────────────┬───────────────────┐
        │                   │                                     │                   │
        ▼                   ▼                                     ▼                   ▼
┌───────────────┐   ┌───────────────┐                     ┌───────────────┐   ┌───────────────┐
│  HustleStudio │   │    ShareHub   │                     │VerifiedBizLink│   │Spark & Spanner│
│  ───────────  │   │  ───────────  │                     │  ───────────  │   │  ───────────  │
│ Capability:   │   │ Capability:   │                     │ Capability:   │   │ Capability:   │
│ • Leads & CRM │   │ • Bookings &  │                     │ • Merchant    │   │ • Diagnostics │
│ • Quotes & PDF│   │   Schedules   │                     │   Trust & VBL │   │ • Job Cards   │
│ • 15% VAT Eng.│   │ • Handover PIN│                     │ • POS Engine  │   │ • OBD Telemetry│
└───────────────┘   └───────────────┘                     └───────────────┘   └───────────────┘
```

Each application:
1. **Owns its local data store** (PostgreSQL, Neon, Firestore, etc.).
2. **Exposes its native strength as an ecosystem capability adapter** (e.g., ShareHub powers the bookings engine; Hustle Studio powers the quote & PDF generation engine).
3. **Consumes capabilities from peer apps** via standardized contracts without duplicating logic.
4. **Maintains independent operation**: If central telemetry or another app is unavailable, local operations continue unimpeded.
5. **Displays unified branding & provenance credit**: **`Powered by ARP Cloud Solutions`**, crediting the engine provider.

---

## 2. Core Capability Subsystems & Provenance

### 2.1 Capability 1: Business Leads & Enquiry Management
- **Originating Application:** Hustle Studio (`E:\Projects\HustleStudio`) + Consolidated Hub (`H:\ts\Consolidated-Hub`)
- **Capability Provenance Credit:** `"Lead Management powered by Hustle Studio • Built on ARP Cloud Solutions"`
- **Architecture:**
  - Standardized Lead Lifecycle: `NEW` → `CONTACTED` → `QUOTED` → `WON` (with `LOST` / `CANCELLED` branches).
  - Webhooks/Events: Emits `lead.created`, `lead.status_changed`, `lead.follow_up_due`.
  - Automation Engine: Adapts Hustle Studio's `sendEmailAutomation` to trigger follow-up reminders.
  - Multi-Tenant Isolation: Every lead record is scoped strictly by `businessId` and tagged with `originApplicationId`.

### 2.2 Capability 2: Quotes & Estimates
- **Originating Application:** Hustle Studio (`E:\Projects\HustleStudio\src\pages\CRM\InvoicesV2.jsx`) + Consolidated Hub (`H:\ts\Consolidated-Hub\src\lib\jobs-db.ts`)
- **Capability Provenance Credit:** `"Quotation & PDF Engine powered by Hustle Studio • Built on ARP Cloud Solutions"`
- **Architecture:**
  - Dynamic line item model with real-time tax calculation (supporting configurable South African VAT at 15%).
  - Configurable milestone payment plans (`JobPlanItem`, e.g. 50% deposit on order, 50% on delivery).
  - Document Rendering: Universal PDF generation adapter based on `jsPDF` + `jspdf-autotable`, supporting custom merchant branding (logo, colors, company address).
  - Hosted Payment Links: Generates direct PayFast checkout URLs for instant quote acceptance and deposit collection.

### 2.3 Capability 3: Appointments & Bookings
- **Originating Application:** ShareHub (`H:\ts\CommunityMarketPlace\db\schema.ts`) + Spark & Spanner (`E:\Projects\Spark-and-Spanner`)
- **Capability Provenance Credit:** `"Booking & Verification Engine powered by ShareHub • Built on ARP Cloud Solutions"`
- **Architecture:**
  - Production-tested Drizzle/PostgreSQL schema adapted into canonical booking contracts.
  - Lifecycle: `REQUESTED` → `PENDING_PAYMENT` → `PENDING_HANDOVER` → `CONFIRMED` → `COMPLETED` → `CANCELLED` (with dispute handling `PENDING_REVIEW` / `RESOLVED`).
  - Verification & Handover PIN: Cryptographic token validation to confirm on-site customer arrival or equipment handover.
  - Double-Booking Prevention: Atomic PostgreSQL transactional locking and time-slot overlap constraints:
    `WHERE resource_id = $1 AND tstzrange(start_time, end_time) && tstzrange($2, $3) AND status NOT IN ('CANCELLED')`.

---

## 3. Shared Identity & Business Context

To seamlessly connect accounts across applications without forcing an unmaintainable single sign-on overhaul:
1. **Business Identity UUID:** A global canonical `businessId` maps across applications.
2. **Partner Key Exchange:** Modeled after VerifiedBizLink's working `HUB_PARTNER_KEY` (`src/lib/studio.ts`), applications authenticate server-to-server with high-entropy cryptographic keys.
3. **Actor Context:** Each request passes:
   - `x-arp-app-id`: Originating application identifier (`verifiedbizlink`, `sharehub`, `hustlestudio`, `spark-spanner`).
   - `x-arp-business-id`: Verified business/tenant ID.
   - `x-arp-user-id`: Authenticated user ID.
   - `Authorization: Bearer <token>`: Validated against the ecosystem registry.

---

## 4. Communication & Notification Layer

Notifications reuse existing infrastructure:
- **Consolidated Hub & Hustle Studio:** Firebase Cloud Messaging (FCM) + SMTP (Titan Email / AWS SES).
- **VerifiedBizLink:** Transactional email stubs / Titan SMTP with retry backoff.
- **Event Outbox:** Local persistent event table / collection logging outbox events before transmission. No heavy message broker (Kafka/RabbitMQ) is required; an idempotent HTTP webhook outbox provides guaranteed delivery.

---

## 5. Centralized Business Telemetry & Cross-App Dashboard

The cross-application dashboard (hosted at `arpcloudsolutions.co.za/admin/overview` or embedded via the partner portal):
- Aggregates KPIs across all connected apps:
  - Total Active Enquiries & Conversion Rates.
  - Outstanding Quotes & Total Quoted Value (ZAR).
  - Upcoming Bookings, Handovers & Resource Utilization.
- Offers multi-dimensional filtering by application, business, date range, and status.
- Remains non-critical: If the central dashboard is down, individual applications function completely without disruption.

---

## 6. Architectural Decision Records (ADRs)

| Decision | Rationale | Alternatives Considered |
| :--- | :--- | :--- |
| **ADR-01: Modular Capability Adapters** | Preserves existing database schemas and operational stability while allowing cross-consumption. | Monolithic database rewrite (rejected: high risk of data loss and downtime). |
| **ADR-02: Capability Provenance Attribution** | Directly credits source applications (ShareHub, Hustle Studio, etc.) while building ARP brand equity. | White-label abstraction (rejected: user explicitly requested provenance credit). |
| **ADR-03: Lightweight Webhook Outbox** | Operates within existing serverless / Node.js runtimes without additional cloud costs. | RabbitMQ / Kafka cluster (rejected: expensive, complex to maintain for current scale). |
| **ADR-04: South African ZAR & VAT First** | Natively handles SARS 15% VAT and ZAR currency while allowing configurable rates. | Hardcoded global tax (rejected: violates localization standards). |
