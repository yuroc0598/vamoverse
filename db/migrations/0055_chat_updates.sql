ALTER TABLE messages DROP CONSTRAINT messages_kind_check;
ALTER TABLE messages ADD CONSTRAINT messages_kind_check CHECK (kind IN ('text', 'system', 'update'));
ALTER TABLE messages ADD COLUMN update_kind text CHECK (update_kind IN (
  'booking_confirmed', 'booking_moved', 'booking_cancelled', 'invite', 'payment_remind', 'payment_sent',
  'lesson_moved', 'court_changed', 'lesson_cancelled', 'camp_day_cancelled', 'camp_day_plan'));
ALTER TABLE messages ADD COLUMN audience text CHECK (audience IN ('coach', 'others'));
ALTER TABLE messages ADD COLUMN recipient_user_id text REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE messages ADD COLUMN event_key text CHECK (length(event_key) BETWEEN 1 AND 200);
ALTER TABLE messages ADD COLUMN title text CHECK (length(title) BETWEEN 1 AND 80);
ALTER TABLE messages ADD COLUMN subject_type text CHECK (subject_type IN ('booking', 'session', 'registration', 'event_day', 'order', 'invite'));
ALTER TABLE messages ADD COLUMN subject_id text CHECK (length(subject_id) BETWEEN 1 AND 100);
ALTER TABLE messages ADD CONSTRAINT messages_update_shape_check CHECK (
  CASE WHEN kind = 'update'
    THEN update_kind IS NOT NULL AND audience IS NOT NULL AND event_key IS NOT NULL AND title IS NOT NULL AND subject_type IS NOT NULL AND subject_id IS NOT NULL
    ELSE update_kind IS NULL AND audience IS NULL AND recipient_user_id IS NULL AND event_key IS NULL AND title IS NULL AND subject_type IS NULL AND subject_id IS NULL
  END);
ALTER TABLE messages ADD CONSTRAINT messages_update_recipient_check CHECK (
  kind <> 'update' OR ((update_kind IN ('booking_confirmed', 'booking_moved', 'booking_cancelled', 'invite', 'payment_remind', 'payment_sent')) = (recipient_user_id IS NOT NULL)));
CREATE UNIQUE INDEX messages_update_event_idx ON messages (conversation_id, event_key, audience, COALESCE(recipient_user_id, '')) WHERE kind = 'update';
