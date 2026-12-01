ALTER TABLE outside_receipts DROP CONSTRAINT outside_receipts_amount_cents_check;
ALTER TABLE outside_receipts ADD CONSTRAINT outside_receipts_amount_cents_check CHECK (amount_cents <> 0);
ALTER TABLE outside_receipts ADD COLUMN reverses_id text UNIQUE REFERENCES outside_receipts(id);
ALTER TABLE outside_receipts ADD CONSTRAINT outside_receipts_reversal_sign CHECK ((reverses_id IS NULL) = (amount_cents > 0));
