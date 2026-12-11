ALTER TABLE messages DROP CONSTRAINT messages_update_kind_check;
ALTER TABLE messages ADD CONSTRAINT messages_update_kind_check CHECK (update_kind IN (
  'booking_confirmed', 'booking_moved', 'booking_cancelled', 'invite', 'payment_remind', 'payment_sent',
  'payment_received', 'dispute', 'refund', 'waitlist',
  'lesson_moved', 'court_changed', 'lesson_cancelled', 'camp_day_cancelled', 'camp_day_plan'));
ALTER TABLE messages DROP CONSTRAINT messages_update_recipient_check;
ALTER TABLE messages ADD CONSTRAINT messages_update_recipient_check CHECK (
  kind <> 'update' OR CASE
    WHEN update_kind IN ('booking_confirmed', 'booking_moved', 'booking_cancelled', 'invite', 'payment_remind',
      'payment_sent', 'payment_received', 'dispute', 'refund', 'waitlist') THEN recipient_user_id IS NOT NULL
    ELSE audience = 'others' OR recipient_user_id IS NULL
  END);
