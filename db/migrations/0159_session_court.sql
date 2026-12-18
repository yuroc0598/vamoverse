-- Build 83 C14: owning coaches may change the court on one future booked
-- occurrence. Courts otherwise live on the offering (shared by all dates);
-- this per-date override keeps siblings and history on the offering court.
-- Null means "inherit the offering court".
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS court_id text REFERENCES courts(id) ON DELETE SET NULL;
