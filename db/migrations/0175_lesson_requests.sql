CREATE TABLE lesson_requests (
  id                  text PRIMARY KEY,
  coach_provider_id   text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  player_id           text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  booked_by_user_id   text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status              text NOT NULL CHECK (status IN ('requested','waitlisted','invited','accepted','declined','withdrawn','expired')),
  kind                text NOT NULL DEFAULT 'private' CHECK (kind IN ('private','hitting')),
  invite_booking_id   text REFERENCES bookings(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE lesson_requests ENABLE ROW LEVEL SECURITY;
CREATE UNIQUE INDEX lesson_requests_one_open ON lesson_requests (coach_provider_id, player_id) WHERE status IN ('requested','waitlisted','invited');
CREATE INDEX lesson_requests_coach_idx ON lesson_requests (coach_provider_id, status);
CREATE INDEX lesson_requests_player_idx ON lesson_requests (player_id);
