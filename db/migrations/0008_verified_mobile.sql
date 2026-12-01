ALTER TABLE users ADD COLUMN phone_verified_at timestamptz;

ALTER TABLE users ADD COLUMN sms_asked_at timestamptz;
ALTER TABLE users ALTER COLUMN notify_sms SET DEFAULT false;
UPDATE users SET notify_sms = false;

CREATE TABLE phone_verifications (
  user_id     text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  phone       text NOT NULL,
  code_hash   text NOT NULL,
  expires_at  timestamptz NOT NULL,
  resend_at   timestamptz NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE phone_verifications ENABLE ROW LEVEL SECURITY;
