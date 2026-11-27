ALTER TABLE event_registrations ADD COLUMN paid_external_cents int NOT NULL DEFAULT 0 CHECK (paid_external_cents >= 0);
