CREATE TABLE devices (
  id            text PRIMARY KEY,
  user_id       text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform      text NOT NULL DEFAULT 'ios' CHECK (platform IN ('ios')),
  token         text NOT NULL UNIQUE CHECK (token ~ '^[0-9a-f]{64,200}$'),
  environment   text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX devices_user_idx ON devices (user_id);
ALTER TABLE devices ENABLE ROW LEVEL SECURITY;

ALTER TABLE notifications ADD COLUMN push_status text NOT NULL DEFAULT 'skipped'
  CONSTRAINT notifications_push_status_check CHECK (push_status IN ('pending', 'sent', 'failed', 'skipped'));
ALTER TABLE notifications ALTER COLUMN push_status SET DEFAULT 'pending';
