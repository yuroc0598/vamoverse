ALTER TABLE event_registrations ADD COLUMN billed_day_starts timestamptz[];
ALTER TABLE event_registrations ADD COLUMN billed_late_day_starts timestamptz[];
