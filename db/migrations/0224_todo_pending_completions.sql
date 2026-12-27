CREATE TABLE todo_pending_completions (
  id           text NOT NULL PRIMARY KEY,
  user_id      text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL,
  data         jsonb NOT NULL,
  cards        jsonb NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX todo_pending_user_idx ON todo_pending_completions (user_id, created_at);
ALTER TABLE todo_pending_completions ENABLE ROW LEVEL SECURITY;
