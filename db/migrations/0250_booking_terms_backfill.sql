UPDATE bookings b SET cancel_window_hours = COALESCE(b.cancel_window_hours, pr.cancel_window_hours),
  late_cancel_fee_pct = COALESCE(b.late_cancel_fee_pct, pr.late_cancel_fee_pct),
  no_show_fee_pct = COALESCE(b.no_show_fee_pct, pr.no_show_fee_pct)
  FROM providers pr WHERE pr.id = b.provider_id
  AND (b.cancel_window_hours IS NULL OR b.late_cancel_fee_pct IS NULL OR b.no_show_fee_pct IS NULL);
UPDATE event_registrations r SET refund_full_days_before = COALESCE(r.refund_full_days_before, e.refund_full_days_before),
  refund_late_pct = COALESCE(r.refund_late_pct, e.late_refund_pct)
  FROM events e WHERE e.id = r.event_id AND (r.refund_full_days_before IS NULL OR r.refund_late_pct IS NULL);
