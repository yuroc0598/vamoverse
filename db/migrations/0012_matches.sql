ALTER TABLE event_options ADD COLUMN format text CHECK (format IN ('singles', 'doubles'));
ALTER TABLE event_options ADD COLUMN gender text CHECK (gender IN ('boys', 'girls', 'men', 'women', 'mixed', 'open'));
ALTER TABLE event_options ADD COLUMN age_min int CHECK (age_min BETWEEN 3 AND 99);
ALTER TABLE event_options ADD COLUMN age_max int CHECK (age_max BETWEEN 3 AND 99);
ALTER TABLE event_options ADD COLUMN level_system text CHECK (level_system IN ('utr', 'ntrp', 'wtn'));
ALTER TABLE event_options ADD COLUMN level_min numeric(4,2);
ALTER TABLE event_options ADD COLUMN level_max numeric(4,2);
ALTER TABLE event_options ADD COLUMN level_tiers text[] CHECK (level_tiers <@ ARRAY['red_ball','orange_ball','green_ball','new','beginner','advanced_beginner','intermediate','advanced']);
ALTER TABLE event_options ADD COLUMN require_linked_rating boolean NOT NULL DEFAULT false;
ALTER TABLE event_options ADD CONSTRAINT event_options_division_check CHECK ((format IS NULL) = (gender IS NULL));
ALTER TABLE event_options ADD CONSTRAINT event_options_division_level_check
  CHECK ((level_system IS NOT NULL OR (level_min IS NULL AND level_max IS NULL)) AND (level_min IS NULL OR level_max IS NULL OR level_min <= level_max));
ALTER TABLE event_options ADD CONSTRAINT event_options_division_age_check CHECK (age_min IS NULL OR age_max IS NULL OR age_min <= age_max);

ALTER TABLE event_registrations ADD COLUMN partner_registration_id text REFERENCES event_registrations(id) ON DELETE SET NULL;
ALTER TABLE event_registrations ADD COLUMN looking_for_partner boolean NOT NULL DEFAULT false;
ALTER TABLE event_registrations ADD COLUMN partner_invite_code text UNIQUE;
ALTER TABLE event_registrations ADD COLUMN seed int CHECK (seed >= 1);
CREATE INDEX event_registrations_partner_idx ON event_registrations (partner_registration_id) WHERE partner_registration_id IS NOT NULL;

CREATE TABLE event_draws (
  option_id     text PRIMARY KEY REFERENCES event_options(id) ON DELETE CASCADE,
  format        text NOT NULL CHECK (format IN ('single_elimination', 'round_robin')),
  seeding       text NOT NULL CHECK (seeding IN ('rating', 'random', 'manual')),
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  size          int NOT NULL,
  generated_at  timestamptz NOT NULL DEFAULT now(),
  published_at  timestamptz
);

CREATE TABLE event_matches (
  id                  text PRIMARY KEY,
  option_id           text NOT NULL REFERENCES event_options(id) ON DELETE CASCADE,
  round               int NOT NULL,
  position            int NOT NULL,
  entry_a             text,
  entry_b             text,
  next_match_id       text REFERENCES event_matches(id) ON DELETE SET NULL,
  next_slot           text CHECK (next_slot IN ('a', 'b')),
  starts_at           timestamptz,
  court_label         text CHECK (length(court_label) <= 40),
  status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scheduled', 'completed')),
  outcome             text CHECK (outcome IN ('completed', 'retired', 'walkover', 'default', 'bye')),
  sets                jsonb,
  match_tiebreak      jsonb,
  winner              text CHECK (winner IN ('a', 'b')),
  updated_by_user_id  text REFERENCES users(id) ON DELETE SET NULL,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (option_id, round, position)
);
CREATE INDEX event_matches_option_idx ON event_matches (option_id, round, position);

ALTER TABLE event_draws ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_matches ENABLE ROW LEVEL SECURITY;
