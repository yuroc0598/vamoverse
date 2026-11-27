CREATE TABLE provider_certifications (
  id           text PRIMARY KEY,
  provider_id  text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  level        text CHECK (length(level) BETWEEN 1 AND 80),
  year_earned  int  NOT NULL CHECK (year_earned BETWEEN 1950 AND 2100),
  expires_on   date,
  proof_url    text CHECK (proof_url ~ '^https://' AND length(proof_url) <= 500),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_on IS NULL OR extract(year FROM expires_on) >= year_earned)
);
CREATE INDEX provider_certifications_provider_idx ON provider_certifications (provider_id);
CREATE INDEX provider_certifications_expiry_idx ON provider_certifications (expires_on) WHERE expires_on IS NOT NULL;
ALTER TABLE provider_certifications ENABLE ROW LEVEL SECURITY;
