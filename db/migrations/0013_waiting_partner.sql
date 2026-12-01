ALTER TABLE event_registrations ADD COLUMN waiting_partner_registration_id text REFERENCES event_registrations(id) ON DELETE SET NULL;
