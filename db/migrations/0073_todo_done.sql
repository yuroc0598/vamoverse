CREATE TABLE todo_done (
  user_id      text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id      text NOT NULL,
  kind         text NOT NULL,
  title        text NOT NULL,
  context      text NOT NULL,
  detail       text NOT NULL,
  path         text NOT NULL,
  at           timestamptz NOT NULL,
  outcome      text NOT NULL,
  command      text NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_id)
);
CREATE INDEX todo_done_recent_idx ON todo_done (user_id, completed_at DESC);
ALTER TABLE todo_done ENABLE ROW LEVEL SECURITY;
