CREATE TABLE account_deletion_proofs (
  user_id            text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  session_id         text NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  state              text NOT NULL CHECK (state IN ('pending', 'proven', 'used')),
  phone              text,
  code_hash          text,
  proof_hash         text,
  attempts           int NOT NULL DEFAULT 0,
  expires_at         timestamptz NOT NULL,
  resend_at          timestamptz,
  used_at            timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (state = 'pending' OR proof_hash IS NOT NULL),
  CHECK (state <> 'pending' OR (code_hash IS NOT NULL AND phone IS NOT NULL)),
  CHECK (state <> 'used' OR used_at IS NOT NULL)
);
ALTER TABLE account_deletion_proofs ENABLE ROW LEVEL SECURITY;
