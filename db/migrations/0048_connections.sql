CREATE TABLE connections (
  user_a      text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b      text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source      text NOT NULL CHECK (source IN ('booking', 'invite', 'request', 'phone_invite')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b)
);
CREATE INDEX connections_user_b_idx ON connections (user_b);
ALTER TABLE connections ENABLE ROW LEVEL SECURITY;

CREATE TABLE connection_requests (
  id            text PRIMARY KEY,
  from_user_id  text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note          text CHECK (length(note) BETWEEN 1 AND 300),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'expired')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  decided_at    timestamptz,
  CHECK (from_user_id <> to_user_id),
  CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX connection_requests_one_pending ON connection_requests (LEAST(from_user_id, to_user_id), GREATEST(from_user_id, to_user_id)) WHERE status = 'pending';
CREATE INDEX connection_requests_to_idx ON connection_requests (to_user_id, status);
ALTER TABLE connection_requests ENABLE ROW LEVEL SECURITY;

ALTER TABLE messages DROP CONSTRAINT messages_system_kind_check;
ALTER TABLE messages ADD CONSTRAINT messages_system_kind_check CHECK (system_kind IN ('booked', 'joined', 'connected'));
