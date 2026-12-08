ALTER TABLE auth_sessions ADD COLUMN primary_proof_at timestamptz;

CREATE TABLE phone_change_challenges (
  user_id          text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  session_id       text NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  from_phone       text,
  new_phone        text NOT NULL,
  reauth           text NOT NULL CHECK (reauth IN ('password', 'sign_in')),
  proof_at         timestamptz,
  credential_stamp text NOT NULL,
  code_hash        text NOT NULL,
  deliverable      boolean NOT NULL,
  expires_at       timestamptz NOT NULL,
  resend_at        timestamptz NOT NULL,
  attempts         int NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE phone_change_notices (
  id              text PRIMARY KEY,
  user_id         text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  prev_phone      text NOT NULL,
  prev_email      text,
  new_phone_last4 text NOT NULL,
  sms_status      text NOT NULL DEFAULT 'pending' CHECK (sms_status IN ('pending', 'sent', 'failed', 'skipped')),
  email_status    text NOT NULL DEFAULT 'pending' CHECK (email_status IN ('pending', 'sent', 'failed', 'skipped')),
  sms_charged     boolean NOT NULL DEFAULT false,
  sms_reason      text,
  attempts        int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX phone_change_notices_due_idx ON phone_change_notices (next_attempt_at)
  WHERE sms_status = 'pending' OR email_status = 'pending';
CREATE INDEX phone_change_challenges_expiry_idx ON phone_change_challenges (expires_at);

ALTER TABLE phone_change_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE phone_change_notices ENABLE ROW LEVEL SECURITY;
