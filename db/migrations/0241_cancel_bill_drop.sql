ALTER TABLE bookings ADD COLUMN cancel_bill_drop_cents int NULL CHECK (cancel_bill_drop_cents IS NULL OR cancel_bill_drop_cents >= 0);
