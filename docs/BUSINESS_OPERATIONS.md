# Business Operations: leads, quotes, bookings and Jarvis

VerifiedBizLink businesses run their enquiries, quotes and appointments in
**Operations** (`/business/operations`). Jarvis can help, but only as far as each
business allows; the backend is always the authority.

## 1. Inventory (what existed, what was reused)

| Need | Already in VerifiedBizLink | Decision |
| --- | --- | --- |
| Who is acting, for which business | `getSession`; POS role resolution (owner → `pos_staff_roles` → read-only platform staff) | **Reused the pattern** in `src/lib/ops/access.ts`. POS staff roles map to ops roles (owner, manager; cashier/stock controller → staff). |
| Transactions | `withTransaction` (Neon WebSocket pool) | Reused for every multi-row write. |
| Versioned migrations | `src/lib/pos/schema.ts` (advisory lock, one transaction per version) | Same design: `src/lib/ops/schema.ts`, `ops_schema_migrations`. |
| VAT | `pos_settings.vat_registered / tax_rate_percent / vat_number`, `businesses.vat_number` | `ops_settings` starts from these on first use; editable in Operations → Settings. |
| Staff | `pos_staff_roles` | Reused as the staff list for calendars and assignment. No new staff table. |
| Email | `sendRawEmail` (GoDaddy SMTP with fallback) | Reused via `src/lib/ops/notify.ts`. |
| Abuse protection | `rateLimit`, `inspectRequestForBots` (honeypot) | Reused on every public route. |
| In-app notices | `notifications` table | Reused (new enquiries, online bookings, Jarvis approval requests, due follow-ups). |
| Jarvis connection | `/api/jarvis/*` with `JARVIS_API_KEY`; `notifyJarvis` webhook | Reused: new endpoint `/api/jarvis/tools`, same key, same webhook. |
| Scheduled jobs | GitHub Actions → `/api/cron/*` with `CRON_SECRET` | New hourly job `/api/cron/ops`. |
| `agent_leads` | VerifiedBizLink's **sales-agent** prospecting (agents signing up businesses) | **Not reused**: a different domain (VBL's own sales, not a business's customers). |
| `/api/contact`, `support_tickets` | Platform support tickets | Not reused: those are for VerifiedBizLink, not for a business. |
| `audit_logs` | Platform-admin audit (UUID entity ids, admin-shaped) | Not reused; ops has `ops_audit_log`, as the POS has `pos_audit_logs`. |
| `/api/arp/*` prototype (Nov 2026) | Leads/quotes/bookings under TEXT ids, never migrated in production | **Replaced** (see `docs/archive/arp-prototype/README.md`). |
| Agent Builder (`E:\Projects\Agent-Builder`) | A separate repository (Jarvis's builder) | Not touched; Jarvis talks to VBL over HTTP only. |

## 2. Data model (`src/lib/ops/migrations.ts`)

Every table has `business_id UUID REFERENCES businesses(id)`, and every query
filters on it. A business id never comes from a request body: it is resolved
from the session (or, for Jarvis, named and checked against the opt-in).

- `ops_settings`: time zone (default Africa/Johannesburg), VAT, quote prefix and counter, validity, terms, booking grid, notice, horizon, reminders, the public switches, and `jarvis_level`.
- `ops_services`: name, duration, buffer, price (nullable), bookable online.
- `ops_working_hours`: the business's weekly hours, or a staff member's own.
- `ops_time_off`: closures and leave.
- `ops_leads`: statuses New → Contacted → Quoted → Won / Lost; source, value, assignee, `next_followup_at`.
- `ops_followups`: follow-ups on a lead.
- `ops_lead_activity`: the timeline (notes, moves, follow-ups, quotes, bookings).
- `ops_quotes` and `ops_quote_items`: integer cents. Revisions share a number (`revision` + 1); the replaced one becomes `superseded`.
- `ops_bookings`: `EXCLUDE USING gist (business_id =, staff_key =, tstzrange(starts_at, blocked_until) &&) WHERE status = 'confirmed'`. **Double-booking is refused by Postgres**, not by a check-then-insert. `blocked_until` = end + the service's buffer.
- `ops_audit_log`: actor type (user, jarvis, customer, system), action and detail.
- `ops_idempotency`: `Idempotency-Key` replays.
- `ops_jarvis_requests`: actions waiting for a person's approval.

## 3. Rules the server enforces

**Roles.**

| Role | What it can do |
| --- | --- |
| Owner | Everything, including the Jarvis level. |
| Manager | Everything except the Jarvis level. |
| Staff | Leads, notes, follow-ups and bookings. No quotes or settings. |
| Platform staff | Read-only, with `?businessId=`. |

**Leads.**
- Allowed moves are listed in `TRANSITIONS`. Won/Lost can reopen to Contacted.
- Sending a quote moves the lead to Quoted; accepting one moves it to Won. A lead never moves backwards automatically.

**Quotes.**
- Only a draft can be edited. Anything sent is changed by **revising** it, so the customer's copy never changes under them.
- A line must have a price, either typed or from the service catalogue. A line with neither is refused: prices are never invented.
- VAT applies only if the business is VAT-registered, on the discounted subtotal, using integer-cent rounding per line.
- Sending creates a fresh private link (`/q/<token>`); only the token's hash is stored. If email fails, the quote is still marked sent and the link is returned, so it can be shared another way (e.g. WhatsApp).
- The first time the customer opens the link, the quote becomes `viewed`. Customers can accept or decline it.
- Quotes past their date expire, both hourly and on open.

**Bookings.**
- Slots are generated in the business's time zone from its working hours, minus time off and existing bookings (plus buffers), at least the notice period ahead and within the horizon.
- If any staff member has their own hours, the business books by staff calendar. Otherwise there is one shared calendar.
- Customers and Jarvis can only take an open slot. Staff can book outside hours.
- Overlaps on the same calendar fail with `SLOT_TAKEN` (409) for everyone.
- Reminders are claimed before sending, so overlapping cron runs never send one twice.

**Idempotency.** Create, send and booking routes accept an `Idempotency-Key` header. The same key returns the first result (`replayed: true`). The same key used for a different operation gets a 422.

## 4. Jarvis (`src/lib/ops/jarvis-tools.ts`)

Jarvis uses `GET` and `POST /api/jarvis/tools` with the existing `x-jarvis-key`.

1. **Opt-in per business:** Operations → Settings → Jarvis, owner only. The levels:
   - `off` (the default);
   - `observe`: read only;
   - `assist`: also prepares leads, notes, follow-ups and catalogue-priced draft quotes;
   - `execute`: also books open slots and records decisions directly.
2. **Approval gates.** These always wait for a person, whatever the level:
   - sending a quote;
   - cancelling or moving a booking;
   - any discount;
   - any price that is not in the catalogue.

   Below `execute`, bookings and recorded decisions also wait. Jarvis gets `202 { status: 'needs_approval', requestId }`. The owner or a manager approves in Operations → Jarvis; the request then runs as "Jarvis (approved by …)", after re-checking that the level still allows it. Jarvis hears the outcome on its webhook. A request expires after 48 hours. Jarvis cannot approve its own requests: approval needs a signed-in session.
3. **Same code path as people.** Tools call the same service functions (validation, tenant checks, audit). There is no SQL in the tool layer.

The tools are:
- `get_business_summary`, `search_leads`, `get_lead`;
- `create_lead`, `update_lead`, `add_lead_note`, `schedule_followup`;
- `create_quote`, `get_quote`, `send_quote`, `record_quote_decision`;
- `list_services`, `list_bookings`, `check_availability`, `create_booking`, `reschedule_booking`, `cancel_booking`.

`GET /api/jarvis/tools` lists them with their parameters and minimum level, and lists the businesses that have opted in. Jarvis is told about new enquiries, online bookings and customer decisions only for businesses that let it in.

## 5. Customer-facing pages (no account)

- `/business/<id>`: the profile has an enquiry form (it becomes a New lead) and, if enabled, a **Book online** button.
- `/book/<businessId>`: choose a service, a time and give your details. You get an email with a manage link.
- `/q/<token>`: the quote. View it, print or save it as PDF, accept or decline.
- `/booking/<token>`: see the booking, or cancel it.

All `/api/public/*` routes are rate-limited, bot-checked, and honour the business's switches. Online booking is **off** until the owner turns it on.

## 6. Running it

- **Schema:** applied automatically on first use, and by `POST /api/setup/migrate`.
- **Cron:** `.github/workflows/scheduled-jobs.yml` → `operations`, hourly. It sends reminders, expires quotes and stale Jarvis requests, and nudges about due follow-ups.
- **Tests:** `npm run test:ops`. It runs 30 end-to-end tests on a throwaway Postgres, including:
  - 10 concurrent bookings for one slot (exactly one wins);
  - concurrent quote numbering;
  - tenant isolation;
  - every Jarvis gate.
- **PDF:** quotes print from the browser (Print → Save as PDF) on `/q/<token>` and on `/business/operations/quotes/<id>/print`. No PDF library was added.

## 7. Not done yet

- **SMS/WhatsApp reminders:** email only. There is no SMS provider in the stack.
- **Deposits or payment at booking:** PayFast is in the stack, but taking money at booking was out of scope.
- **Recurring appointments and multi-resource services** (e.g. a room *and* a person).
- **Customer records across leads:** each lead holds its own contact details; there is no customers table yet.
