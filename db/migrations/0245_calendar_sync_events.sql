CREATE TABLE calendar_sync_events (
  user_id           text NOT NULL,
  provider          text NOT NULL CHECK (provider IN ('google', 'outlook')),
  item_uid          text NOT NULL,
  provider_event_id text NOT NULL,
  sync_hash         text NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, provider, item_uid),
  FOREIGN KEY (user_id, provider) REFERENCES calendar_sync_connections (user_id, provider) ON DELETE CASCADE
);
ALTER TABLE calendar_sync_events ENABLE ROW LEVEL SECURITY;
