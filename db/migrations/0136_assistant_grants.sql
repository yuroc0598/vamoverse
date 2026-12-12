CREATE TABLE assistant_grants (
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id   text NOT NULL,
  client_name text NOT NULL DEFAULT '',
  scopes      text[] NOT NULL DEFAULT '{}',
  roles       text[] NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at  timestamptz,
  PRIMARY KEY (user_id, client_id)
);
CREATE INDEX assistant_grants_client_idx ON assistant_grants (client_id);
ALTER TABLE assistant_grants ENABLE ROW LEVEL SECURITY;

CREATE TABLE assistant_audit_log (
  id           text NOT NULL PRIMARY KEY,
  grant_id     text,
  user_id      text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tool         text NOT NULL,
  command      text NOT NULL DEFAULT '',
  input_hash   text NOT NULL,
  status       text NOT NULL CHECK (status IN ('ok', 'denied', 'error')),
  error_reason text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_audit_log_user_idx ON assistant_audit_log (user_id);
CREATE INDEX assistant_audit_log_grant_idx ON assistant_audit_log (grant_id);
ALTER TABLE assistant_audit_log ENABLE ROW LEVEL SECURITY;

ALTER TABLE messages ADD COLUMN sent_via text;
