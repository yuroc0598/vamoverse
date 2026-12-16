ALTER TABLE messages DROP CONSTRAINT messages_kind_check;
ALTER TABLE messages ADD CONSTRAINT messages_kind_check CHECK (kind IN ('text', 'system', 'update', 'location', 'contact'));
ALTER TABLE messages DROP CONSTRAINT messages_text_sender_check;
ALTER TABLE messages ADD CONSTRAINT messages_text_sender_check CHECK ((kind IN ('text', 'location', 'contact')) = (sender_user_id IS NOT NULL));
ALTER TABLE messages ADD COLUMN loc_lat double precision CHECK (loc_lat BETWEEN -90 AND 90);
ALTER TABLE messages ADD COLUMN loc_lng double precision CHECK (loc_lng BETWEEN -180 AND 180);
ALTER TABLE messages ADD COLUMN loc_label text CHECK (loc_label IS NULL OR length(loc_label) BETWEEN 1 AND 120);
ALTER TABLE messages ADD COLUMN contact_player_id text REFERENCES players(id) ON DELETE SET NULL;
ALTER TABLE messages ADD COLUMN contact_provider_id text REFERENCES providers(id) ON DELETE SET NULL;
ALTER TABLE messages ADD CONSTRAINT messages_location_shape_check CHECK (
  CASE WHEN kind = 'location'
    THEN loc_lat IS NOT NULL AND loc_lng IS NOT NULL
      AND contact_player_id IS NULL AND contact_provider_id IS NULL
      AND update_kind IS NULL AND audience IS NULL AND recipient_user_id IS NULL AND event_key IS NULL AND title IS NULL AND subject_type IS NULL AND subject_id IS NULL
    ELSE loc_lat IS NULL AND loc_lng IS NULL AND loc_label IS NULL
  END);
ALTER TABLE messages ADD CONSTRAINT messages_contact_shape_check CHECK (
  CASE WHEN kind = 'contact'
    THEN (contact_player_id IS NULL OR contact_provider_id IS NULL)
      AND loc_lat IS NULL AND loc_lng IS NULL AND loc_label IS NULL
      AND update_kind IS NULL AND audience IS NULL AND recipient_user_id IS NULL AND event_key IS NULL AND title IS NULL AND subject_type IS NULL AND subject_id IS NULL
    ELSE contact_player_id IS NULL AND contact_provider_id IS NULL
  END);
