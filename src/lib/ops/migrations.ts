/**
 * Business Operations schema: leads, quotes, bookings, and what Jarvis may do.
 *
 * Applied in order by ensureOpsSchema() (src/lib/ops/schema.ts) and recorded
 * in ops_schema_migrations. Never edit a migration that has shipped; add one.
 *
 * Every table carries business_id (a real foreign key to businesses) and every
 * query filters on it: one business can never see or change another's rows.
 */

const V1_FOUNDATION = `
-- Double-booking is refused by the database (an exclusion constraint), not by
-- a check-then-insert that two requests can both pass.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- One row per business: its time zone, quote numbering and terms, booking
-- rules, and how far Jarvis may act for it (off until the owner opts in).
CREATE TABLE IF NOT EXISTS ops_settings (
  business_id             UUID PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  timezone                TEXT NOT NULL DEFAULT 'Africa/Johannesburg',
  currency                TEXT NOT NULL DEFAULT 'ZAR',
  vat_registered          BOOLEAN NOT NULL DEFAULT false,
  vat_rate_bps            INTEGER NOT NULL DEFAULT 1500 CHECK (vat_rate_bps BETWEEN 0 AND 10000),
  vat_number              TEXT,
  quote_prefix            TEXT NOT NULL DEFAULT 'Q',
  next_quote_number       INTEGER NOT NULL DEFAULT 1,
  quote_valid_days        INTEGER NOT NULL DEFAULT 14 CHECK (quote_valid_days BETWEEN 1 AND 365),
  quote_terms             TEXT,
  booking_slot_minutes    INTEGER NOT NULL DEFAULT 30 CHECK (booking_slot_minutes BETWEEN 5 AND 240),
  booking_notice_minutes  INTEGER NOT NULL DEFAULT 120 CHECK (booking_notice_minutes >= 0),
  booking_horizon_days    INTEGER NOT NULL DEFAULT 60 CHECK (booking_horizon_days BETWEEN 1 AND 365),
  public_booking_enabled  BOOLEAN NOT NULL DEFAULT false,
  public_enquiry_enabled  BOOLEAN NOT NULL DEFAULT true,
  reminder_hours_before   INTEGER NOT NULL DEFAULT 24 CHECK (reminder_hours_before BETWEEN 0 AND 168),
  jarvis_level            TEXT NOT NULL DEFAULT 'off' CHECK (jarvis_level IN ('off', 'observe', 'assist', 'execute')),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- What the business sells by time or by job. Prices here are the only prices
-- Jarvis may put on a quote without a person confirming them.
CREATE TABLE IF NOT EXISTS ops_services (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id       UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name              TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description       TEXT,
  duration_minutes  INTEGER NOT NULL DEFAULT 60 CHECK (duration_minutes BETWEEN 5 AND 1440),
  buffer_minutes    INTEGER NOT NULL DEFAULT 0 CHECK (buffer_minutes BETWEEN 0 AND 240),
  price_cents       BIGINT CHECK (price_cents IS NULL OR price_cents >= 0),
  bookable_online   BOOLEAN NOT NULL DEFAULT true,
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ops_services_business ON ops_services (business_id) WHERE is_active;

-- Weekly working hours. user_id NULL = the business's own hours (used when a
-- booking has no staff member); a staff member's rows replace them for that
-- person. Minutes from local midnight in the business's time zone.
CREATE TABLE IF NOT EXISTS ops_working_hours (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id   UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id       UUID REFERENCES users(id) ON DELETE CASCADE,
  weekday       SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_minute  SMALLINT NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute    SMALLINT NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  CHECK (end_minute > start_minute)
);
CREATE INDEX IF NOT EXISTS idx_ops_hours_business ON ops_working_hours (business_id, user_id);

-- Leave, public holidays, closures. user_id NULL closes the whole business.
CREATE TABLE IF NOT EXISTS ops_time_off (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id   UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id       UUID REFERENCES users(id) ON DELETE CASCADE,
  starts_at     TIMESTAMPTZ NOT NULL,
  ends_at       TIMESTAMPTZ NOT NULL,
  reason        TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_ops_time_off_business ON ops_time_off (business_id, starts_at);

-- Leads & enquiries: New -> Contacted -> Quoted -> Won / Lost.
CREATE TABLE IF NOT EXISTS ops_leads (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id           UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_name         TEXT NOT NULL CHECK (length(btrim(customer_name)) BETWEEN 1 AND 160),
  customer_email        TEXT,
  customer_phone        TEXT,
  source                TEXT NOT NULL DEFAULT 'manual'
                          CHECK (source IN ('manual', 'profile', 'website', 'phone', 'walk_in', 'referral', 'social', 'jarvis', 'other')),
  service_interest      TEXT,
  message               TEXT,
  estimated_value_cents BIGINT CHECK (estimated_value_cents IS NULL OR estimated_value_cents >= 0),
  status                TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'quoted', 'won', 'lost')),
  lost_reason           TEXT,
  assigned_user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  next_followup_at      TIMESTAMPTZ,
  created_by_user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (customer_email IS NOT NULL OR customer_phone IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_ops_leads_business ON ops_leads (business_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ops_leads_followup ON ops_leads (business_id, next_followup_at) WHERE next_followup_at IS NOT NULL;

-- Follow-ups due on a lead. lead.next_followup_at mirrors the earliest open one.
CREATE TABLE IF NOT EXISTS ops_followups (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id       UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  lead_id           UUID NOT NULL REFERENCES ops_leads(id) ON DELETE CASCADE,
  due_at            TIMESTAMPTZ NOT NULL,
  note              TEXT,
  assigned_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  done_at           TIMESTAMPTZ,
  notified_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ops_followups_due ON ops_followups (business_id, due_at) WHERE done_at IS NULL;

-- The timeline: every note, status change, follow-up, quote and booking on a lead.
CREATE TABLE IF NOT EXISTS ops_lead_activity (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id   UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  lead_id       UUID NOT NULL REFERENCES ops_leads(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  body          TEXT,
  meta          JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_label   TEXT NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ops_lead_activity ON ops_lead_activity (lead_id, created_at);

-- Quotes: Draft -> Sent -> Viewed -> Accepted / Declined / Expired.
-- A revision is a new quote with the same number and revision + 1; the one it
-- replaces becomes 'superseded'. Amounts are integer cents.
CREATE TABLE IF NOT EXISTS ops_quotes (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id         UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  lead_id             UUID REFERENCES ops_leads(id) ON DELETE SET NULL,
  quote_number        TEXT NOT NULL,
  revision            INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  previous_quote_id   UUID REFERENCES ops_quotes(id) ON DELETE SET NULL,
  customer_name       TEXT NOT NULL,
  customer_email      TEXT,
  customer_phone      TEXT,
  status              TEXT NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft', 'sent', 'viewed', 'accepted', 'declined', 'expired', 'superseded')),
  currency            TEXT NOT NULL DEFAULT 'ZAR',
  vat_registered      BOOLEAN NOT NULL,
  vat_rate_bps        INTEGER NOT NULL,
  subtotal_cents      BIGINT NOT NULL DEFAULT 0,
  discount_cents      BIGINT NOT NULL DEFAULT 0,
  vat_cents           BIGINT NOT NULL DEFAULT 0,
  total_cents         BIGINT NOT NULL DEFAULT 0,
  valid_until         DATE NOT NULL,
  notes               TEXT,
  terms               TEXT,
  public_token_hash   TEXT UNIQUE,
  sent_at             TIMESTAMPTZ,
  viewed_at           TIMESTAMPTZ,
  decided_at          TIMESTAMPTZ,
  decision_note       TEXT,
  decided_by          TEXT,
  created_by_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, quote_number, revision)
);
CREATE INDEX IF NOT EXISTS idx_ops_quotes_business ON ops_quotes (business_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ops_quotes_lead ON ops_quotes (lead_id);

CREATE TABLE IF NOT EXISTS ops_quote_items (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id          UUID NOT NULL REFERENCES ops_quotes(id) ON DELETE CASCADE,
  business_id       UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  position          INTEGER NOT NULL,
  service_id        UUID REFERENCES ops_services(id) ON DELETE SET NULL,
  description       TEXT NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 300),
  quantity_milli    BIGINT NOT NULL CHECK (quantity_milli > 0),
  unit_price_cents  BIGINT NOT NULL CHECK (unit_price_cents >= 0),
  discount_bps      INTEGER NOT NULL DEFAULT 0 CHECK (discount_bps BETWEEN 0 AND 10000),
  line_total_cents  BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ops_quote_items_quote ON ops_quote_items (quote_id, position);

-- Appointments. staff_key folds "no staff member" into one shared calendar so
-- the exclusion constraint covers it too.
CREATE TABLE IF NOT EXISTS ops_bookings (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id         UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  service_id          UUID REFERENCES ops_services(id) ON DELETE SET NULL,
  service_name        TEXT NOT NULL,
  staff_user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  staff_key           UUID GENERATED ALWAYS AS (COALESCE(staff_user_id, '00000000-0000-0000-0000-000000000000'::uuid)) STORED,
  lead_id             UUID REFERENCES ops_leads(id) ON DELETE SET NULL,
  quote_id            UUID REFERENCES ops_quotes(id) ON DELETE SET NULL,
  customer_name       TEXT NOT NULL,
  customer_email      TEXT,
  customer_phone      TEXT,
  starts_at           TIMESTAMPTZ NOT NULL,
  ends_at             TIMESTAMPTZ NOT NULL,
  blocked_until       TIMESTAMPTZ NOT NULL,
  status              TEXT NOT NULL DEFAULT 'confirmed'
                        CHECK (status IN ('confirmed', 'cancelled', 'completed', 'no_show')),
  source              TEXT NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'online', 'jarvis', 'quote')),
  notes               TEXT,
  cancel_reason       TEXT,
  cancelled_by        TEXT,
  manage_token_hash   TEXT UNIQUE,
  reminder_sent_at    TIMESTAMPTZ,
  created_by_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at > starts_at),
  CHECK (blocked_until >= ends_at),
  CONSTRAINT ops_bookings_no_overlap EXCLUDE USING gist (
    business_id WITH =,
    staff_key WITH =,
    tstzrange(starts_at, blocked_until, '[)') WITH &&
  ) WHERE (status = 'confirmed')
);
CREATE INDEX IF NOT EXISTS idx_ops_bookings_business ON ops_bookings (business_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_ops_bookings_reminder ON ops_bookings (starts_at) WHERE status = 'confirmed' AND reminder_sent_at IS NULL;

-- Who did what. actor_type: user, jarvis, customer (public pages), system (cron).
CREATE TABLE IF NOT EXISTS ops_audit_log (
  id            BIGSERIAL PRIMARY KEY,
  business_id   UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  actor_type    TEXT NOT NULL CHECK (actor_type IN ('user', 'jarvis', 'customer', 'system')),
  actor_user_id UUID,
  actor_label   TEXT NOT NULL,
  action        TEXT NOT NULL,
  entity_type   TEXT NOT NULL,
  entity_id     UUID,
  detail        JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ops_audit_business ON ops_audit_log (business_id, created_at DESC);

-- Replays: the same Idempotency-Key for the same business returns the first
-- result instead of doing the work twice (a retried request, a Jarvis retry).
CREATE TABLE IF NOT EXISTS ops_idempotency (
  business_id   UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  key           TEXT NOT NULL,
  operation     TEXT NOT NULL,
  response      JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (business_id, key)
);

-- Jarvis asked to do something that needs a person's yes. A signed-in owner or
-- manager approves it in VerifiedBizLink; only then does it run.
CREATE TABLE IF NOT EXISTS ops_jarvis_requests (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id     UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  tool            TEXT NOT NULL,
  args            JSONB NOT NULL,
  summary         TEXT NOT NULL,
  reasons         TEXT[] NOT NULL DEFAULT '{}',
  status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'failed')),
  result          JSONB,
  error           TEXT,
  decided_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at      TIMESTAMPTZ,
  expires_at      TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ops_jarvis_requests ON ops_jarvis_requests (business_id, status, created_at DESC);
`;

export const OPS_MIGRATIONS: Array<{ version: number; name: string; sql: string }> = [
  { version: 1, name: 'foundation: settings, services, hours, leads, quotes, bookings, audit, jarvis', sql: V1_FOUNDATION },
];

export const LATEST_OPS_SCHEMA_VERSION = OPS_MIGRATIONS[OPS_MIGRATIONS.length - 1].version;
