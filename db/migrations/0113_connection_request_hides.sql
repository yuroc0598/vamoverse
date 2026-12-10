CREATE TABLE connection_request_hides (
  request_id  text NOT NULL REFERENCES connection_requests(id) ON DELETE CASCADE,
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hidden_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, user_id)
);
CREATE INDEX connection_request_hides_user_idx ON connection_request_hides (user_id);
ALTER TABLE connection_request_hides ENABLE ROW LEVEL SECURITY;
