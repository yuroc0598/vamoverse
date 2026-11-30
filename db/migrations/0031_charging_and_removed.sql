ALTER TABLE bookings DROP CONSTRAINT bookings_payment_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_payment_status_check CHECK (payment_status IN (
  'none','due','charging','paid','paid_external','credit','refunded','waived','failed','disputed'));
ALTER TABLE bookings ADD COLUMN removed_by_provider boolean NOT NULL DEFAULT false;
