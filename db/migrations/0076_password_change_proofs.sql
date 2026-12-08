CREATE TABLE password_change_proofs (
  user_id            text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  session_id         text NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  method             text NOT NULL CHECK (method IN ('password', 'sms')),
  state              text NOT NULL CHECK (state IN ('pending', 'proven', 'used')),
  credential_stamp   text NOT NULL,
  phone              text,
  code_hash          text,
  proof_hash         text,
  attempts           int NOT NULL DEFAULT 0,
  weak_attempts      int NOT NULL DEFAULT 0,
  expires_at         timestamptz NOT NULL,
  resend_at          timestamptz,
  used_at            timestamptz,
  new_password_stamp text,
  result_stamp       text,
  signed_out         int,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (state = 'pending' OR proof_hash IS NOT NULL),
  CHECK (state <> 'pending' OR (method = 'sms' AND code_hash IS NOT NULL AND phone IS NOT NULL)),
  CHECK (state <> 'used' OR (used_at IS NOT NULL AND new_password_stamp IS NOT NULL AND result_stamp IS NOT NULL AND signed_out IS NOT NULL)),
  CHECK (method <> 'sms' OR phone IS NOT NULL)
);

CREATE INDEX password_change_proofs_expiry_idx ON password_change_proofs (expires_at);

ALTER TABLE password_change_proofs ENABLE ROW LEVEL SECURITY
