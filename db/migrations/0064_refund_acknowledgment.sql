ALTER TABLE refunds_due
  ADD COLUMN payer_ack_required boolean NOT NULL DEFAULT false,
  ADD COLUMN payer_acknowledged_at timestamptz,
  ADD CONSTRAINT refunds_due_payer_ack_check
    CHECK (payer_acknowledged_at IS NULL OR (payer_ack_required AND sent_at IS NOT NULL AND payer_acknowledged_at >= sent_at));
