ALTER TABLE event_registrations DROP CONSTRAINT event_registrations_status_check;
ALTER TABLE event_registrations ADD CONSTRAINT event_registrations_status_check
  CHECK (status IN ('held','confirmed','waitlisted','offered','cancelled','expired','declined','withdrawn','invited','late_cancelled'));
