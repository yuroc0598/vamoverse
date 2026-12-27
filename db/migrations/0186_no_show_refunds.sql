CREATE TABLE booking_no_show_refunds (
  booking_id  text NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  payment_id  text NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  cents       int NOT NULL DEFAULT 0 CHECK (cents >= 0),
  fee_cents   int NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),
  PRIMARY KEY (booking_id, payment_id)
);

ALTER TABLE booking_no_show_refunds ENABLE ROW LEVEL SECURITY;
