ALTER TABLE messages DROP CONSTRAINT messages_update_kind_check;
ALTER TABLE messages ADD CONSTRAINT messages_update_kind_check CHECK (update_kind IN (
  'booking_confirmed', 'booking_moved', 'booking_cancelled', 'invite', 'payment_remind', 'payment_sent',
  'payment_received', 'dispute', 'refund', 'waitlist',
  'lesson_moved', 'court_changed', 'lesson_cancelled', 'camp_day_cancelled', 'camp_day_plan',
  'change_request', 'change_answer', 'camp_cancelled', 'change_ended', 'booking_cancelled_family',
  'pack_bought', 'pack_bought_cash', 'waitlist_left', 'join_request', 'invite_cancelled', 'lesson_request'));
ALTER TABLE messages DROP CONSTRAINT messages_update_recipient_check;
ALTER TABLE messages ADD CONSTRAINT messages_update_recipient_check CHECK (
  kind <> 'update' OR CASE
    WHEN update_kind IN ('booking_confirmed', 'booking_moved', 'booking_cancelled', 'invite', 'payment_remind',
      'payment_sent', 'payment_received', 'dispute', 'refund', 'waitlist', 'invite_cancelled') THEN recipient_user_id IS NOT NULL
    WHEN update_kind IN ('change_request', 'change_answer', 'camp_cancelled', 'change_ended', 'booking_cancelled_family',
      'pack_bought', 'pack_bought_cash', 'waitlist_left', 'join_request', 'lesson_request') THEN audience = 'coach' OR recipient_user_id IS NOT NULL
    ELSE audience = 'others' OR recipient_user_id IS NULL
  END);
ALTER TABLE messages DROP CONSTRAINT messages_subject_type_check;
ALTER TABLE messages ADD CONSTRAINT messages_subject_type_check CHECK (subject_type IN ('booking', 'session', 'registration', 'event_day', 'order', 'invite', 'change', 'purchase', 'lesson_request'));
