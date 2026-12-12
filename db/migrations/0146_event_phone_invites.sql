CREATE TABLE event_phone_invites (
  event_id    text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  option_id   text NOT NULL REFERENCES event_options(id) ON DELETE CASCADE,
  invite_id   text NOT NULL REFERENCES client_invites(id) ON DELETE CASCADE,
  delivered_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (option_id, invite_id)
);
CREATE INDEX event_phone_invites_waiting_idx ON event_phone_invites (invite_id) WHERE delivered_at IS NULL;
ALTER TABLE event_phone_invites ENABLE ROW LEVEL SECURITY;
