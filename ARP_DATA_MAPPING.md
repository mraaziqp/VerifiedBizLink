# ARP CLOUD SOLUTIONS — DATA MAPPING SPECIFICATION
**Document ID:** `ARP_DATA_MAPPING.md`  
**Version:** `1.0.0`  
**Date:** `2026-11-23`  
**Author:** Principal Software Architect & Ecosystem Integration Lead  

---

## 1. Canonical Entity Model Overview

To avoid rewriting working databases or causing data desynchronization, the ARP Cloud Solutions integration layer maps existing application schemas to canonical entities via bidirectional adapters.

```mermaid
classDiagram
    class Business {
        +UUID id
        +String name
        +String slug
        +String email
        +String phone
        +String vatNumber
        +Boolean isVerified
    }
    class Lead {
        +UUID id
        +UUID businessId
        +String originAppId
        +String customerName
        +String customerEmail
        +String status
        +Integer estimatedValueCents
        +Timestamp createdAt
    }
    class Quote {
        +UUID id
        +UUID businessId
        +UUID leadId
        +String quoteNumber
        +Integer subtotalCents
        +Float vatRatePercent
        +Integer totalCents
        +String status
        +JSON lineItems
    }
    class Booking {
        +UUID id
        +UUID businessId
        +UUID quoteId
        +String originAppId
        +Timestamp startDate
        +Timestamp endDate
        +String status
        +String verificationCode
        +Integer totalAmountCents
    }

    Business "1" --> "*" Lead : owns
    Lead "0..1" --> "1" Quote : converts to
    Quote "0..1" --> "1" Booking : converts to
    Business "1" --> "*" Booking : manages
```

---

## 2. Capability 1: Leads & Enquiries Data Mapping

| Canonical Field | Type | Hustle Studio (`E:\Projects\HustleStudio`) | Consolidated Hub (`H:\ts\Consolidated-Hub`) | VerifiedBizLink (`H:\ts\VerifiedBizLink`) |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID / String` | Firestore Doc ID (`doc.id`) | Firestore Doc ID (`doc.id`) | Generated UUID / Inquiry ID |
| `businessId` | `UUID / String` | `activeTenantId` | `hub_tracked_apps.id` or Client ID | `businesses.id` |
| `originAppId` | `String` | `'hustlestudio'` | `'consolidated-hub'` | `'verifiedbizlink'` |
| `customerName` | `String` | `name` | `name` | `name` / `user.full_name` |
| `customerEmail`| `String` | `email` | `email` | `email` / `user.email` |
| `customerPhone`| `String` | `phone` (in notes/meta) | `phone` | `phone` |
| `status` | `Enum` | `status` (`New`, `Contacted`, `Proposal Sent`, `Won`) | `status` (`new`, `viewed`, `in-progress`, `completed`, `declined`) | `'new'`, `'contacted'`, `'closed'` |
| `description` | `String` | `notes` | `projectDescription` | `message` |
| `estimatedValue` | `Integer (cents)` | `dealValue` | `budget` (parsed to cents) | Calculated |
| `createdAt` | `Timestamp` | `createdAt` (serverTimestamp) | `createdAt` (Unix ms) | `created_at` (PostgreSQL) |

---

## 3. Capability 2: Quotes & Estimates Data Mapping

| Canonical Field | Type | Hustle Studio (`InvoicesV2.jsx`) | Consolidated Hub (`jobs-db.ts` / `invoices-db.ts`) | VerifiedBizLink (`studio/quote`) |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID / String` | Custom Invoice ID (`INV-...`) | `job.id` / `invoice.id` | Partner Quote Ref |
| `businessId` | `UUID / String` | `activeTenantId` | Client ID / Portal Slug | `businesses.id` |
| `quoteNumber` | `String` | `customization.invoiceNumber` | `invoiceNumber` (e.g. `INV-001`) | Quote Reference |
| `lineItems` | `Array<Item>` | `lineItems` (`description`, `quantity`, `price`) | Job milestones / Items | Catalog item quote |
| `subtotalCents`| `Integer` | `totals.subtotal * 100` | Derived from items | Derived |
| `vatRatePercent`| `Float` | `customization.taxRate` (default `15`) | Configurable | `15.0` (standard SA VAT) |
| `totalCents` | `Integer` | `totals.total * 100` | `invoice.amount * 100` | Total quoted cents |
| `status` | `Enum` | `'Draft'`, `'Sent'`, `'Paid'` | `quoted`, `accepted`, `in-progress`, `paid` | `'pending'`, `'accepted'` |
| `currency` | `String` | `customization.currency` (`'R'` / `'ZAR'`) | `currency` (`'R'` / `'ZAR'`) | `'ZAR'` |

---

## 4. Capability 3: Appointments & Bookings Data Mapping

The canonical booking model maps directly from **ShareHub's** production Drizzle schema:

| Canonical Field | Type | ShareHub (`CommunityMarketPlace/db/schema.ts`) | Spark & Spanner (`E:\Projects\Spark-and-Spanner`) |
| :--- | :--- | :--- | :--- |
| `id` | `UUID / String` | `bookings.id` (`text`) | Appointment Doc ID |
| `businessId` | `UUID / String` | Host User ID / Group ID (`trustGroups.id`) | Workshop / Technician ID |
| `resourceId` | `String` | `bookings.listing_id` | Vehicle VIN / Bay ID |
| `customerId` | `String` | `bookings.renter_id` | Client User ID |
| `status` | `Enum` | `bookings.status` (`PENDING_PAYMENT`, `PENDING_HANDOVER`, `ACTIVE`, `COMPLETED`, `CANCELLED`) | `scheduled`, `in_progress`, `completed` |
| `disputeStatus` | `Enum` | `bookings.dispute_status` (`NONE`, `PENDING_REVIEW`, `RESOLVED`) | N/A |
| `verificationCode`| `String` | `bookings.verification_code` (Handover PIN / QR) | QR Job Card Token |
| `startDate` | `Timestamp` | `bookings.start_date` (`timestamp`) | Appointment Start |
| `endDate` | `Timestamp` | `bookings.end_date` (`timestamp`) | Appointment End |
| `totalAmountCents`| `Integer` | `bookings.total_amount_in_cents` | Service Fee Cents |
| `depositAmountCents`| `Integer`| `bookings.deposit_amount_in_cents` | Deposit Cents |
| `conditionLog` | `Array<Log>` | `condition_logs` (`PICKUP`, `RETURN`) | Vehicle Inward Condition Report |

---

## 5. Bidirectional Adapter Transformation Pipeline

```
[Local Database Store]
         │
         ▼
[Local Data Mapper] ────────► Validates local constraints & tenant ID
         │
         ▼
[Canonical Contract Object] ──► Injects _arpEcosystem provenance metadata
         │
         ▼
[Peer App or Central UI] ────► Consumes standard JSON without schema leakage
```
