ALTER TABLE users ADD COLUMN password_set_at timestamptz;
ALTER TABLE users DROP COLUMN sms_asked_at;
ALTER TABLE users ALTER COLUMN notify_sms SET DEFAULT true;
DROP TABLE phone_verifications;

CREATE TABLE auth_codes (
  phone       text PRIMARY KEY,
  purpose     text NOT NULL CHECK (purpose IN ('signUp','signIn','resetPassword')),
  code_hash   text NOT NULL,
  expires_at  timestamptz NOT NULL,
  resend_at   timestamptz NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE auth_codes ENABLE ROW LEVEL SECURITY;

ALTER TABLE users ADD COLUMN password_hash text;

CREATE TABLE auth_sessions (
  id                  text PRIMARY KEY,
  user_id             text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind                text NOT NULL CHECK (kind IN ('app','web')),
  access_hash         text NOT NULL UNIQUE,
  access_expires_at   timestamptz NOT NULL,
  refresh_hash        text,
  prev_refresh_hash   text,
  rotated_at          timestamptz,
  refresh_expires_at  timestamptz,
  user_agent          text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  last_used_at        timestamptz NOT NULL DEFAULT now(),
  revoked_at          timestamptz
);
CREATE INDEX auth_sessions_user_idx ON auth_sessions (user_id) WHERE revoked_at IS NULL;
ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE providers ADD COLUMN setup_dismissed_at timestamptz;
