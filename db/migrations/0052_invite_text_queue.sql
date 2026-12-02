CREATE TABLE invite_text_queue (
  provider_id      text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  phone            text NOT NULL,
  body             text NOT NULL CHECK (length(body) <= 480),
  prev_texted_at   timestamptz,
  attempts         int NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz NOT NULL DEFAULT now(),
  last_error       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, phone)
);
CREATE INDEX invite_text_queue_due_idx ON invite_text_queue (next_attempt_at);
ALTER TABLE invite_text_queue ENABLE ROW LEVEL SECURITY;
