CREATE TABLE assistant_preapprovals (
  user_id    text NOT NULL,
  family     text NOT NULL CHECK (family IN ('claude', 'chatgpt', 'other')),
  scope      text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, family)
);
ALTER TABLE assistant_preapprovals ENABLE ROW LEVEL SECURITY;
