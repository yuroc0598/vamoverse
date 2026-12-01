ALTER TABLE bookings ADD COLUMN sent_back_cents int NOT NULL DEFAULT 0 CHECK (sent_back_cents >= 0);

ALTER TABLE event_registrations ADD COLUMN sent_back_cents int NOT NULL DEFAULT 0 CHECK (sent_back_cents >= 0);
