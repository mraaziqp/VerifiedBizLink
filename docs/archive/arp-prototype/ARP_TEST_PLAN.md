# ARP CLOUD SOLUTIONS — VERIFICATION & TEST PLAN
**Document ID:** `ARP_TEST_PLAN.md`  
**Version:** `1.0.0`  
**Date:** `2026-11-23`  
**Author:** Principal QA Architect & Ecosystem Integration Lead  

---

## 1. Testing Scope & Methodology

The ARP Cloud Solutions integration verification suite ensures end-to-end reliability across five testing tiers:
1. **Unit & Contract Tests:** Validates schema parsing, math calculations (15% VAT, discounts), and status state machines.
2. **Adapter Isolation Tests:** Validates each application adapter against mock and live data stores.
3. **Cross-Application Flow Tests:** Verifies the complete customer journey: `Enquiry Created (App A) → Lead Managed (Hustle Studio) → Quote Generated & Sent (Hustle Studio / Hub) → Quote Accepted & Paid (PayFast) → Booking Scheduled (ShareHub) → Work Completed`.
4. **Security & Multi-Tenant Isolation Tests:** Probes cross-tenant access, IDOR vulnerabilities, and unauthorized role elevation.
5. **Branding & Accessibility Verification:** Validates `ARPPoweredBy` component rendering, contrast ratios, and theme switching.

---

## 2. Test Case Matrix

### 2.1 Capability 1: Business Leads & Enquiry Management
| Test ID | Description | Expected Outcome | Originating Engine Tested |
| :--- | :--- | :--- | :--- |
| `TC-LEAD-01` | Create lead manually via API | HTTP 201, Lead in `NEW` status with `originAppId` recorded | Hustle Studio |
| `TC-LEAD-02` | Inbound enquiry from public form | Auto-associates with target `businessId` | Hub / VerifiedBizLink |
| `TC-LEAD-03` | Status transition to `CONTACTED` | Dispatches follow-up email notification | Hustle Studio |
| `TC-LEAD-04` | Cross-tenant enquiry access | HTTP 403 / 404; Tenant B cannot read Tenant A leads | Security Gateway |
| `TC-LEAD-05` | Convert lead to quote | Creates draft quotation referencing original `leadId` | Consolidated Hub |

### 2.2 Capability 2: Quotes & Estimates
| Test ID | Description | Expected Outcome | Originating Engine Tested |
| :--- | :--- | :--- | :--- |
| `TC-QUOTE-01` | Calculate line items with 15% VAT | Subtotal + 15% VAT = Total (half-up rounding to cent) | Hustle Studio |
| `TC-QUOTE-02` | Apply custom discount | Reduces subtotal before VAT calculation | Hustle Studio |
| `TC-QUOTE-03` | Generate PDF quote | Returns valid binary PDF with merchant logo, table, footers | Hustle Studio (`jsPDF`) |
| `TC-QUOTE-04` | Provenance attribution on PDF | Footer displays "Powered by ARP Cloud Solutions" | Hustle Studio / ARP |
| `TC-QUOTE-05` | Accept quotation & generate PayFast link | Status becomes `ACCEPTED`, returns checkout URL | Consolidated Hub |

### 2.3 Capability 3: Appointments & Bookings
| Test ID | Description | Expected Outcome | Originating Engine Tested |
| :--- | :--- | :--- | :--- |
| `TC-BOOK-01` | Availability query | Returns available slots respecting business hours and buffers | ShareHub |
| `TC-BOOK-02` | Prevent double-booking | Refuses overlapping slot request with `SLOT_UNAVAILABLE` | ShareHub (Drizzle) |
| `TC-BOOK-03` | Create booking from accepted quote | Associates `quoteId`, sets status `PENDING_HANDOVER` | ShareHub |
| `TC-BOOK-04` | Generate Handover PIN | Generates secure 8-character verification token | ShareHub |
| `TC-BOOK-05` | Verify Handover PIN | Correct PIN transitions status to `ACTIVE`; incorrect PIN increments counter | ShareHub |
| `TC-BOOK-06` | Brute force PIN lockout | 5 wrong attempts locks booking verification for 15 minutes | Security Gateway |

### 2.4 Cross-Application E2E Regression
| Test ID | Scenario | Expected Outcome |
| :--- | :--- | :--- |
| `TC-E2E-01` | User discovers business in **VerifiedBizLink**, submits enquiry | Lead appears in **Hustle Studio CRM** pipeline |
| `TC-E2E-02` | Merchant sends quote from **Hustle Studio** to client | Client receives quote link, reviews PDF, clicks accept |
| `TC-E2E-03` | Client pays 50% deposit via **PayFast (Consolidated Hub)** | Payment confirmed; booking automatically booked in **ShareHub** |
| `TC-E2E-04` | Merchant opens **Consolidated Business Dashboard** | Live KPI counters increment; transaction visible across apps |
| `TC-E2E-05` | All interfaces display attribution | Shows "Powered by ARP Cloud Solutions" with origin credit |
