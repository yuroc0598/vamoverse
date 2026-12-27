OPEN_BILL = """SELECT r.id, GREATEST(0, COALESCE(r.balance_due_cents, r.price_cents)
    - CASE WHEN r.sent_at IS NULL THEN 0 ELSE GREATEST(0, COALESCE(r.sent_cents, 0) - COALESCE(r.sent_back_cents, 0)) END)::int AS cents
  FROM event_registrations r
  WHERE r.status IN ('held','offered','confirmed','late_cancelled') AND r.payment_status IN ('due','failed')
    AND EXISTS (SELECT 1 FROM event_registrations m WHERE m.id = ANY($1) AND m.event_id = r.event_id AND m.booked_by_user_id = r.booked_by_user_id)"""
