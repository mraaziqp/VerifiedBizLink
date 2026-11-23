# ARP CLOUD SOLUTIONS — API & CAPABILITY CONTRACTS
**Document ID:** `ARP_API_CONTRACTS.md`  
**Version:** `1.0.0`  
**Date:** `2026-11-23`  
**Author:** Principal Software Architect & Ecosystem Integration Lead  

---

## 1. Common Specification & Protocols

All shared ARP capabilities adhere to standard RESTful principles, JSON payloads, ISO 8601 timestamps, and UTF-8 encoding.

### 1.1 Common Request Headers
```http
Authorization: Bearer <arp_service_or_partner_token>
Content-Type: application/json
x-arp-app-id: <origin_app_id>       # e.g., 'verifiedbizlink', 'sharehub', 'hustlestudio'
x-arp-business-id: <uuid>           # Target merchant/tenant ID
x-arp-user-id: <uuid>               # Originating user ID
x-arp-idempotency-key: <uuid>       # Optional idempotency key for mutation requests
```

### 1.2 Common Error Response Schema
```json
{
  "success": false,
  "error": {
    "code": "RESOURCE_NOT_FOUND",
    "message": "The requested booking does not exist or does not belong to this tenant.",
    "details": {},
    "timestamp": "2026-11-23T10:00:00.000Z"
  }
}
```

---

## 2. Business Leads & Enquiry Management Contract

### 2.1 Endpoints Overview
| Method | Endpoint | Description | Sourced / Credited From |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/leads` | Create a new lead or customer enquiry | Hustle Studio / Consolidated Hub |
| `GET` | `/api/v1/leads` | List and filter leads for a business | Hustle Studio |
| `GET` | `/api/v1/leads/:id` | Retrieve lead details, notes & audit trail | Hustle Studio |
| `PATCH` | `/api/v1/leads/:id/status` | Update lead status (`NEW`, `CONTACTED`, `QUOTED`, `WON`, `LOST`) | Hustle Studio |
| `POST` | `/api/v1/leads/:id/notes` | Add an internal note or communication record | Hustle Studio |
| `POST` | `/api/v1/leads/:id/convert` | Convert lead into quote or direct booking | Consolidated Hub |

### 2.2 Payload Schema: `POST /api/v1/leads`
```json
{
  "name": "Sipho Khumalo",
  "email": "sipho.k@example.co.za",
  "phone": "+27821234567",
  "source": "verifiedbizlink_directory",
  "serviceType": "Commercial POS Installation",
  "description": "Looking for 2 tills and Tap to Pay setup for retail store in Soweto.",
  "estimatedValueCents": 1500000,
  "currency": "ZAR",
  "customFields": {
    "branchCount": 2,
    "currentSystem": "Manual Cash"
  }
}
```

---

## 3. Quotes & Estimates Engine Contract

### 3.1 Endpoints Overview
| Method | Endpoint | Description | Sourced / Credited From |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/quotes` | Create quotation (from lead or scratch) | Hustle Studio |
| `GET` | `/api/v1/quotes` | List business quotations | Hustle Studio |
| `GET` | `/api/v1/quotes/:id` | Get quotation details & line items | Hustle Studio |
| `GET` | `/api/v1/quotes/:id/pdf` | Generate / download branded PDF | Hustle Studio (`jsPDF` engine) |
| `POST` | `/api/v1/quotes/:id/send` | Dispatch quote link via email to customer | Hustle Studio |
| `POST` | `/api/v1/quotes/:id/accept` | Customer accepts quotation (records timestamp & IP) | Consolidated Hub |
| `POST` | `/api/v1/quotes/:id/convert` | Convert accepted quote into booking or job | Consolidated Hub |

### 3.2 Payload Schema: `POST /api/v1/quotes`
```json
{
  "leadId": "lead-847294",
  "client": {
    "name": "Khumalo Retailers",
    "email": "sipho.k@example.co.za",
    "phone": "+27821234567",
    "address": "124 Vilakazi St, Soweto, 1804"
  },
  "lineItems": [
    {
      "description": "VerifiedBizLink POS Terminal Setup & Hardware",
      "quantity": 2,
      "unitPriceCents": 450000
    },
    {
      "description": "On-Site Staff Training & Configuration",
      "quantity": 1,
      "unitPriceCents": 150000
    }
  ],
  "vatRatePercent": 15.0,
  "currency": "ZAR",
  "milestones": [
    { "label": "50% Commitment Deposit", "percent": 50 },
    { "label": "50% On Handover & Go-Live", "percent": 50 }
  ],
  "expiryDays": 14,
  "notes": "Payment terms: EFT or Card via PayFast. Valid for 14 days."
}
```

---

## 4. Appointments & Bookings Engine Contract

### 4.1 Endpoints Overview
| Method | Endpoint | Description | Sourced / Credited From |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/bookings/availability` | Query available date/time slots | ShareHub / Hustle Studio |
| `POST` | `/api/v1/bookings` | Create an appointment / booking request | ShareHub (`bookings` schema) |
| `GET` | `/api/v1/bookings` | List business appointments & bookings | ShareHub |
| `GET` | `/api/v1/bookings/:id` | Get booking details, handover PIN, status | ShareHub |
| `POST` | `/api/v1/bookings/:id/confirm` | Confirm booking request | ShareHub |
| `POST` | `/api/v1/bookings/:id/handover` | Validate handover PIN / digital token | ShareHub (`verificationCode`) |
| `POST` | `/api/v1/bookings/:id/condition` | Record pickup/return inspection log | ShareHub (`conditionLogs`) |
| `POST` | `/api/v1/bookings/:id/reschedule` | Reschedule booking date/time | ShareHub |
| `POST` | `/api/v1/bookings/:id/cancel` | Cancel booking (applies policy & refunds) | ShareHub |

### 4.2 Payload Schema: `POST /api/v1/bookings`
```json
{
  "quoteId": "quote-99210",
  "resourceId": "resource-pos-tech-1",
  "customer": {
    "name": "Sipho Khumalo",
    "email": "sipho.k@example.co.za",
    "phone": "+27821234567"
  },
  "startDate": "2026-12-01T09:00:00+02:00",
  "endDate": "2026-12-01T12:00:00+02:00",
  "totalAmountCents": 1050000,
  "depositAmountCents": 525000,
  "currency": "ZAR",
  "notes": "On-site setup and installation."
}
```

---

## 5. Provenance & Attribution Metadata Contract

Every payload returned across the ecosystem includes an attribution object acknowledging both ARP Cloud Solutions and the capability provider:

```json
{
  "data": { ... },
  "_arpEcosystem": {
    "poweredBy": "ARP Cloud Solutions",
    "attributionUrl": "https://arpcloudsolutions.co.za",
    "capability": "appointments_and_bookings",
    "originEngine": "ShareHub",
    "originUrl": "https://market.arpcloudsolutions.co.za",
    "badgeText": "Bookings powered by ShareHub • Built on ARP Cloud Solutions"
  }
}
```
