ALTER TABLE devices ADD COLUMN registration text;
ALTER TABLE devices ADD COLUMN registration_session text;

CREATE TABLE sign_out_proofs (
  id                   text PRIMARY KEY,
  session_id           text NOT NULL,
  user_id              text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  secret_hash          text NOT NULL,
  device_registration  text,
  expires_at           timestamptz NOT NULL,
  used_at              timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sign_out_proofs_session_idx ON sign_out_proofs (session_id);
CREATE INDEX sign_out_proofs_expiry_idx ON sign_out_proofs (expires_at);
ALTER TABLE sign_out_proofs ENABLE ROW LEVEL SECURITY;
