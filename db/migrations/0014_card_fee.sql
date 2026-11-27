ALTER TABLE payments
  ADD COLUMN processing_fee_cents int NOT NULL DEFAULT 0 CHECK (processing_fee_cents >= 0),
  ADD COLUMN fee_refund_requested_cents int NOT NULL DEFAULT 0 CHECK (fee_refund_requested_cents >= 0),
  ADD COLUMN fee_refunded_cents int NOT NULL DEFAULT 0 CHECK (fee_refunded_cents >= 0),
  ADD CONSTRAINT payments_fee_refunds_check CHECK (fee_refund_requested_cents <= processing_fee_cents AND fee_refunded_cents <= processing_fee_cents);

ALTER TABLE payment_refunds
  ADD COLUMN processing_fee_cents int NOT NULL DEFAULT 0 CHECK (processing_fee_cents >= 0);
