CREATE TABLE session_phone_invites (
  session_id    text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  invite_id     text NOT NULL REFERENCES client_invites(id) ON DELETE CASCADE,
  delivered_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX session_phone_invites_waiting_idx ON session_phone_invites (invite_id) WHERE delivered_at IS NULL;

ALTER TABLE session_phone_invites ENABLE ROW LEVEL SECURITY;
