CREATE TABLE events (
  id                       text PRIMARY KEY,
  creator_provider_id      text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  kind                     text NOT NULL CHECK (kind IN ('camp', 'match')),
  status                   text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'cancelled', 'completed')),
  title                    text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  description              text CHECK (length(description) <= 4000),
  audience                 text NOT NULL DEFAULT 'adults' CHECK (audience IN ('adults', 'juniors', 'all')),
  timezone                 text NOT NULL,
  court_id                 text REFERENCES courts(id) ON DELETE SET NULL,
  location_name            text CHECK (length(location_name) <= 120),
  location_note            text CHECK (length(location_note) <= 500),
  payment_rule             text NOT NULL CHECK (payment_rule IN ('free', 'pay_now', 'external')),
  capacity                 int CHECK (capacity BETWEEN 1 AND 500),
  age_min                  int CHECK (age_min BETWEEN 3 AND 99),
  age_max                  int CHECK (age_max BETWEEN 3 AND 99),
  level_system             text CHECK (level_system IN ('utr', 'ntrp', 'wtn')),
  level_min                numeric(4,2),
  level_max                numeric(4,2),
  level_tiers              text[] CHECK (level_tiers <@ ARRAY['red_ball','orange_ball','green_ball','new','beginner','advanced_beginner','intermediate','advanced']),
  require_linked_rating    boolean NOT NULL DEFAULT false,
  signup_deadline          timestamptz,
  refund_full_days_before  int NOT NULL DEFAULT 7 CHECK (refund_full_days_before BETWEEN 0 AND 60),
  late_refund_pct          int NOT NULL DEFAULT 50 CHECK (late_refund_pct BETWEEN 0 AND 100),
  listed                   boolean NOT NULL DEFAULT true,
  cancel_reason            text CHECK (length(cancel_reason) <= 300),
  published_at             timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CHECK (age_min IS NULL OR age_max IS NULL OR age_min <= age_max),
  CHECK (level_system IS NOT NULL OR (level_min IS NULL AND level_max IS NULL)),
  CHECK (level_min IS NULL OR level_max IS NULL OR level_min <= level_max)
);
CREATE INDEX events_creator_idx ON events (creator_provider_id, status);
CREATE INDEX events_listed_idx ON events (status, listed) WHERE status = 'published';

CREATE TABLE event_days (
  id             text PRIMARY KEY,
  event_id       text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  date           date NOT NULL,
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,
  status         text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'cancelled')),
  cancel_reason  text CHECK (length(cancel_reason) <= 300),
  UNIQUE (event_id, date),
  CHECK (ends_at > starts_at)
);
CREATE INDEX event_days_time_idx ON event_days (starts_at) WHERE status = 'scheduled';

CREATE TABLE event_hosts (
  id                  text PRIMARY KEY,
  event_id            text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id             text REFERENCES users(id) ON DELETE CASCADE,
  invite_email        text,
  invite_phone        text,
  role                text NOT NULL CHECK (role IN ('creator', 'cohost')),
  status              text NOT NULL CHECK (status IN ('invited', 'accepted', 'declined', 'removed')),
  invited_by_user_id  text REFERENCES users(id) ON DELETE SET NULL,
  invited_at          timestamptz NOT NULL DEFAULT now(),
  responded_at        timestamptz,
  CHECK (user_id IS NOT NULL OR invite_email IS NOT NULL OR invite_phone IS NOT NULL)
);
CREATE UNIQUE INDEX event_hosts_one_per_user ON event_hosts (event_id, user_id) WHERE user_id IS NOT NULL AND status IN ('invited', 'accepted');
CREATE INDEX event_hosts_user_idx ON event_hosts (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX event_hosts_pending_contact_idx ON event_hosts (lower(invite_email), invite_phone) WHERE user_id IS NULL AND status = 'invited';

CREATE TABLE event_options (
  id                 text PRIMARY KEY,
  event_id           text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  label              text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  price_cents        int NOT NULL CHECK (price_cents BETWEEN 0 AND 1000000),
  early_price_cents  int CHECK (early_price_cents BETWEEN 0 AND 1000000),
  early_until        date,
  capacity           int CHECK (capacity BETWEEN 1 AND 500),
  day_ids            text[] NOT NULL,
  position           int NOT NULL DEFAULT 0,
  CHECK ((early_price_cents IS NULL) = (early_until IS NULL)),
  CHECK (early_price_cents IS NULL OR early_price_cents < price_cents)
);
CREATE INDEX event_options_event_idx ON event_options (event_id, position);

CREATE TABLE event_waivers (
  id                  text PRIMARY KEY,
  event_id            text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  version             int NOT NULL,
  body                text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  created_by_user_id  text REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, version)
);

CREATE TABLE event_registrations (
  id                        text PRIMARY KEY,
  event_id                  text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  option_id                 text NOT NULL REFERENCES event_options(id) ON DELETE CASCADE,
  provider_id               text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  player_id                 text REFERENCES players(id) ON DELETE SET NULL,
  player_name               text NOT NULL,
  booked_by_user_id         text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status                    text NOT NULL CHECK (status IN ('held','confirmed','waitlisted','offered','cancelled','expired','declined','withdrawn')),
  payment_rule              text NOT NULL CHECK (payment_rule IN ('free', 'pay_now', 'external')),
  price_cents               int NOT NULL CHECK (price_cents >= 0),
  payment_status            text NOT NULL DEFAULT 'none' CHECK (payment_status IN ('none','due','paid','paid_external','refunded','waived','failed','disputed')),
  balance_due_cents         int CHECK (balance_due_cents >= 0),
  hold_expires_at           timestamptz,
  offer_expires_at          timestamptz,
  waitlisted_at             timestamptz,
  cancelled_at              timestamptz,
  cancelled_by_user_id      text REFERENCES users(id) ON DELETE SET NULL,
  paid_external_at          timestamptz,
  photo_consent             boolean NOT NULL,
  waiver_id                 text REFERENCES event_waivers(id),
  waiver_signature_name     text CHECK (length(waiver_signature_name) <= 80),
  waiver_agreed_by_user_id  text REFERENCES users(id) ON DELETE SET NULL,
  waiver_agreed_at          timestamptz,
  waiver_ip                 text,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX event_registrations_one_open ON event_registrations (option_id, player_id)
  WHERE status IN ('held', 'confirmed', 'waitlisted', 'offered');
CREATE INDEX event_registrations_event_idx ON event_registrations (event_id, status);
CREATE INDEX event_registrations_booker_idx ON event_registrations (booked_by_user_id);
CREATE INDEX event_registrations_expiring_idx ON event_registrations (status, hold_expires_at, offer_expires_at) WHERE status IN ('held', 'offered');

CREATE TABLE event_registration_changes (
  id               text PRIMARY KEY,
  registration_id  text NOT NULL REFERENCES event_registrations(id) ON DELETE CASCADE,
  by_user_id       text REFERENCES users(id) ON DELETE SET NULL,
  kind             text NOT NULL CHECK (kind IN ('move', 'withdraw')),
  before           jsonb NOT NULL,
  after            jsonb NOT NULL,
  at               timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE event_attendance (
  registration_id    text NOT NULL REFERENCES event_registrations(id) ON DELETE CASCADE,
  event_day_id       text NOT NULL REFERENCES event_days(id) ON DELETE CASCADE,
  status             text NOT NULL CHECK (status IN ('present', 'absent')),
  marked_by_user_id  text REFERENCES users(id) ON DELETE SET NULL,
  marked_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (registration_id, event_day_id)
);

ALTER TABLE payments ADD COLUMN registration_id text REFERENCES event_registrations(id) ON DELETE SET NULL;
ALTER TABLE payments DROP CONSTRAINT payments_purpose_check;
ALTER TABLE payments ADD CONSTRAINT payments_purpose_check CHECK (purpose IN ('booking','package','late_cancel_fee','no_show_fee','card_setup','event'));
CREATE INDEX payments_registration_idx ON payments (registration_id) WHERE registration_id IS NOT NULL;
ALTER TABLE payment_reminders ADD CONSTRAINT payment_reminders_registration_fkey FOREIGN KEY (registration_id) REFERENCES event_registrations(id) ON DELETE CASCADE;

ALTER TABLE conversations ADD COLUMN event_id text REFERENCES events(id) ON DELETE CASCADE;
ALTER TABLE conversations DROP CONSTRAINT conversations_kind_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_kind_check CHECK (kind IN ('direct', 'offering', 'event', 'event_direct'));
ALTER TABLE conversations DROP CONSTRAINT conversations_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_offering_check CHECK ((kind = 'offering') = (offering_id IS NOT NULL));
ALTER TABLE conversations DROP CONSTRAINT conversations_check1;
ALTER TABLE conversations ADD CONSTRAINT conversations_direct_check CHECK ((kind IN ('direct', 'event_direct')) = (direct_user_id IS NOT NULL));
ALTER TABLE conversations ADD CONSTRAINT conversations_event_check CHECK ((kind IN ('event', 'event_direct')) = (event_id IS NOT NULL));
ALTER TABLE conversations DROP CONSTRAINT conversations_provider_id_direct_user_id_key;
CREATE UNIQUE INDEX conversations_one_direct ON conversations (provider_id, direct_user_id) WHERE kind = 'direct';
CREATE UNIQUE INDEX conversations_one_event_thread ON conversations (event_id) WHERE kind = 'event';
CREATE UNIQUE INDEX conversations_one_event_direct ON conversations (event_id, direct_user_id) WHERE kind = 'event_direct';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['events','event_days','event_hosts','event_options','event_waivers','event_registrations',
                           'event_registration_changes','event_attendance'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
