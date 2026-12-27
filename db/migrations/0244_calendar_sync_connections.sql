CREATE TABLE calendar_sync_connections (
  user_id           text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider          text NOT NULL CHECK (provider IN ('google', 'outlook')),
  state             text NOT NULL DEFAULT 'not_connected' CHECK (state IN ('not_connected', 'choose_calendar', 'connected', 'needs_permission', 'calendar_gone')),
  calendar_ref      text,
  calendar_name     text,
  access_token      text,
  refresh_token     text,
  token_expires_at  timestamptz,
  last_synced_at    timestamptz,
  note              text,
  sync_cursor       text,
  sync_locked_until timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, provider)
);
ALTER TABLE calendar_sync_connections ENABLE ROW LEVEL SECURITY;

CREATE TABLE calendar_sync_oauth_states (
  state         text PRIMARY KEY,
  user_id       text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider      text NOT NULL CHECK (provider IN ('google', 'outlook')),
  client        text NOT NULL CHECK (client IN ('web', 'ios')),
  code_verifier text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL
);
ALTER TABLE calendar_sync_oauth_states ENABLE ROW LEVEL SECURITY;

CREATE TABLE calendar_sync_grants (
  ticket     text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider   text NOT NULL CHECK (provider IN ('google', 'outlook')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
ALTER TABLE calendar_sync_grants ENABLE ROW LEVEL SECURITY;
