CREATE TABLE event_spot_fees (
  registration_id text NOT NULL REFERENCES event_registrations(id) ON DELETE CASCADE,
  day_id text NOT NULL REFERENCES event_days(id) ON DELETE CASCADE,
  fee_share_cents int NOT NULL CHECK (fee_share_cents >= 0 AND fee_share_cents <= 1000000),
  PRIMARY KEY (registration_id, day_id)
);
ALTER TABLE event_spot_fees ENABLE ROW LEVEL SECURITY;
