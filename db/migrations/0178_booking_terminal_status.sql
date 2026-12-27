ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check CHECK (status IN (
  'held','invited','requested','confirmed','waitlisted','offered',
  'cancelled','late_cancelled','no_show','attended','expired','declined',
  'withdrawn','superseded'));
