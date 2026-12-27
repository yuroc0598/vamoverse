CREATE TABLE share_texts (
  id         text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone      text NOT NULL CHECK (phone ~ '^\+1[0-9]{10}$'),
  texted     int NOT NULL DEFAULT 0 CHECK (texted >= 0),
  sent_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, phone)
);

ALTER TABLE share_texts ENABLE ROW LEVEL SECURITY;

CREATE TABLE share_text_queue (
  user_id         text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone           text NOT NULL,
  body            text NOT NULL CHECK (length(body) <= 480),
  attempts        int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, phone)
);

ALTER TABLE share_text_queue ENABLE ROW LEVEL SECURITY;
